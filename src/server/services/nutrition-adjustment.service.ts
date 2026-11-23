import { Prisma } from "@/generated/prisma/client";

import {
  addDays,
  ageInYears,
  DEFAULT_TIMEZONE,
  diffDays,
  toLocalDate,
} from "@/core/dates";
import { Sex } from "@/core/enums";
import {
  CALORIE_ADJUSTMENT_VERSION,
  deficitPerformanceHint,
  evaluateCalorieAdjustment,
  type CalorieAdjustment,
  type CalorieAdjustmentInput,
} from "@/core/nutrition/calorie-adjustment";
import {
  HISTORY_WINDOW_DAYS,
  listMeasurements,
} from "@/server/repositories/body-measurement.repo";
import { NUTRITION_CONFIG } from "@/core/config/nutrition-config";
import { GoalType } from "@/core/enums";
import { assessPerformance, type PerformanceAssessment } from "@/core/insights";
import type {
  DeficitPerformanceInput,
  PerformanceSnapshot,
} from "@/core/nutrition/calorie-adjustment";
import {
  listAllTargets,
  listGoals,
  type NutritionTargetFull,
} from "@/server/repositories/cycle.repo";
import { listIntake } from "@/server/repositories/intake.repo";
import { findLastDeloadLocalDate } from "@/server/repositories/training-context.repo";
import {
  findLastRejectedCalorieAdjustment,
  persistCalorieAdjustment,
} from "@/server/repositories/nutrition-target.repo";
import {
  energyEstimateRow,
  getCurrentMaintenance,
} from "@/server/services/cycle.service";
import { getTrainingAnalysis } from "@/server/services/fatigue.service";
import type { TrainingAnalysis } from "@/core/training/analysis";
import {
  getActiveGoal,
  getProfileById,
} from "@/server/repositories/profile.repo";
import { toEngineGoal, toEnginePoints } from "@/server/services/body.service";

/**
 * Ajuste calórico por tendencia de peso: lee, pregunta al motor puro y, cuando
 * el usuario responde, persiste.
 *
 * LEER NO ESCRIBE. La sugerencia se calcula al vuelo en cada visita: no se
 * guarda nada hasta que el usuario acepta o la descarta. En ese momento se
 * RECALCULA en el servidor —nunca se confía en lo que trae el cliente— y se
 * guardan juntas la decisión del motor, la recomendación y, si se aceptó, el
 * nuevo objetivo.
 */

/** La sugerencia que el usuario vio ya no es la que el motor da ahora. */
export class StaleAdjustmentError extends Error {
  constructor() {
    super(
      "La sugerencia ha cambiado desde que abriste la pantalla. Revísala de nuevo.",
    );
    this.name = "StaleAdjustmentError";
  }
}

/** Ingesta registrada que se mira (la ventana más larga del motor + confirmación). */
const INTAKE_WINDOW_DAYS = 120;

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? null)) as Prisma.InputJsonValue;
}

/**
 * Último CAMBIO de calorías dentro del ciclo activo. El objetivo con el que
 * empezó el ciclo (o el del onboarding) no es un cambio: su arranque ya lo
 * cubre la fase inicial/estabilización.
 */
function lastChangeInCycle(
  targets: readonly NutritionTargetFull[],
  cycleStart: string | null,
): CalorieAdjustmentInput["lastChange"] {
  if (cycleStart === null) return null;
  for (let i = targets.length - 1; i > 0; i--) {
    const t = targets[i];
    if (t.effectiveFrom <= cycleStart) break;
    const prev = targets[i - 1];
    if (t.kcal !== prev.kcal) {
      return {
        localDate: t.effectiveFrom,
        direction: t.kcal > prev.kcal ? "UP" : "DOWN",
      };
    }
  }
  return null;
}

/** Tipo del ciclo inmediatamente anterior, si el activo empezó justo después. */
async function previousGoalTypeFor(
  profileId: string,
  activeStart: string,
): Promise<GoalType | null> {
  const goals = await listGoals(profileId);
  const idx = goals.findIndex(
    (g) => g.status === "ACTIVE" && g.startDate === activeStart,
  );
  if (idx <= 0) return null;
  const prev = goals[idx - 1];
  const prevEnd = prev.endDate ?? addDays(activeStart, -1);
  if (
    diffDays(prevEnd, activeStart) >
    NUTRITION_CONFIG.regimeStart.contiguousCycleDays
  ) {
    return null;
  }
  const type = GoalType.safeParse(prev.type);
  return type.success ? type.data : null;
}

/** Políticas que miran el rendimiento: recomposición y definición (R9). */
const USES_PERFORMANCE = new Set(["RECOMP", "FAT_LOSS"]);

/**
 * Rendimiento de hoy, solo cuando la política lo usa: leer el análisis de
 * entrenamiento no es gratis y las demás no lo necesitan.
 */
async function performanceFor(
  profileId: string,
  goalType: string | undefined,
  given: PerformanceAssessment | null | undefined,
  now: Date,
): Promise<PerformanceAssessment | null> {
  if (given !== undefined) return given;
  if (goalType === undefined || !USES_PERFORMANCE.has(goalType)) return null;
  const training = await getTrainingAnalysis(profileId, now).catch(() => null);
  return training ? assessPerformance(training) : null;
}

const snapshotOf = (p: PerformanceAssessment): PerformanceSnapshot => ({
  trend: p.trend,
  judged: p.judged,
  declining: p.declining,
});

/**
 * Entrada de R9 (definición). La lectura de hace una semana y la última
 * descarga solo se leen si HOY el rendimiento cae: es el único caso en el que
 * la regla puede decir algo, y así el resto de visitas no pagan dos consultas.
 */
async function deficitPerformanceFor(
  profileId: string,
  goalType: string | undefined,
  performance: PerformanceAssessment | null,
  todayLocalDate: string,
  now: Date,
): Promise<DeficitPerformanceInput | null> {
  if (goalType !== "FAT_LOSS" || performance === null) return null;
  const today = snapshotOf(performance);
  if (today.trend !== "DECLINING") {
    return { now: today, weekAgo: null, lastDeloadLocalDate: null };
  }
  const lagMs =
    NUTRITION_CONFIG.calorieAdjustment.confirmationLagDays * 86_400_000;
  const [weekAgo, lastDeloadLocalDate] = await Promise.all([
    getTrainingAnalysis(profileId, new Date(now.getTime() - lagMs))
      .then((t) => snapshotOf(assessPerformance(t)))
      .catch(() => null),
    findLastDeloadLocalDate(profileId, todayLocalDate).catch(() => null),
  ]);
  return { now: today, weekAgo, lastDeloadLocalDate };
}

async function buildInput(
  profileId: string,
  todayLocalDate: string,
  givenPerformance: PerformanceAssessment | null | undefined,
  now: Date,
): Promise<CalorieAdjustmentInput | null> {
  const [profile, goalRow, records, targets, lastRejected, intake] =
    await Promise.all([
      getProfileById(profileId),
      getActiveGoal(profileId),
      listMeasurements(
        profileId,
        addDays(todayLocalDate, -HISTORY_WINDOW_DAYS),
        todayLocalDate,
      ),
      listAllTargets(profileId),
      findLastRejectedCalorieAdjustment(profileId),
      listIntake(
        profileId,
        addDays(todayLocalDate, -INTAKE_WINDOW_DAYS),
        todayLocalDate,
      ),
    ]);
  if (!profile) return null;
  const sex = Sex.safeParse(profile.sex);
  if (!sex.success) return null;

  const goal = toEngineGoal(goalRow);
  const performance = await performanceFor(
    profileId,
    goalRow?.type,
    givenPerformance,
    now,
  );
  const inForce = targets.filter((t) => t.effectiveFrom <= todayLocalDate);
  const current = inForce.at(-1);

  return {
    todayLocalDate,
    sex: sex.data,
    ageYears: ageInYears(profile.birthDate, todayLocalDate),
    heightCm: profile.heightCm,
    goal: goal && goalRow ? { ...goal, startDate: goalRow.startDate } : null,
    measurements: toEnginePoints(records),
    currentTarget: current
      ? {
          kcal: current.kcal,
          proteinG: current.proteinG,
          fatG: current.fatG,
          carbsG: current.carbsG,
          effectiveFrom: current.effectiveFrom,
        }
      : null,
    lastChange: lastChangeInCycle(inForce, goalRow?.startDate ?? null),
    lastRejectedLocalDate: lastRejected,
    intake: intake.map((d) => ({
      localDate: d.localDate,
      kcal: d.kcal,
      proteinG: d.proteinG,
    })),
    previousGoalType: goalRow
      ? await previousGoalTypeFor(profileId, goalRow.startDate)
      : null,
    performanceTrend: performance?.trend ?? null,
    deficitPerformance: await deficitPerformanceFor(
      profileId,
      goalRow?.type,
      performance,
      todayLocalDate,
      now,
    ),
  };
}

/**
 * Lo que el motor diría hoy para este perfil. `null` sin perfil válido.
 *
 * `performance` lo usan la recomposición (subir calorías si bajas de peso Y
 * el rendimiento cae) y la definición (R9: el rendimiento cae tras una
 * descarga). Quien ya tiene el análisis de entrenamiento lo pasa; si no, se
 * lee aquí cuando hace falta.
 */
export async function getCalorieAdjustment(
  profileId: string,
  now: Date = new Date(),
  performance?: PerformanceAssessment | null,
): Promise<CalorieAdjustment | null> {
  const input = await buildInput(
    profileId,
    toLocalDate(now, DEFAULT_TIMEZONE),
    performance,
    now,
  );
  return input ? evaluateCalorieAdjustment(input) : null;
}

/**
 * Aviso de R9 para la tarjeta de recuperación de `/train`: "tu rendimiento cae
 * tras la descarga y estás en déficit; mira Calorías". `null` casi siempre.
 *
 * Solo pregunta al ajuste calórico si HOY el rendimiento cae —es la única
 * situación en que R9 puede decir algo—, así que en una visita normal no cuesta
 * ninguna consulta. Ante cualquier fallo, `null`: un aviso de nutrición no
 * puede romper la pantalla de entrenar.
 */
export async function getDeficitPerformanceHint(
  profileId: string,
  training: TrainingAnalysis,
  now: Date = new Date(),
): Promise<string | null> {
  try {
    const performance = assessPerformance(training);
    if (performance.trend !== "DECLINING") return null;
    return deficitPerformanceHint(
      await getCalorieAdjustment(profileId, now, performance),
    );
  } catch {
    return null;
  }
}

/**
 * Acepta o descarta la sugerencia vigente.
 *
 * `expectedKcal` es lo que el usuario VIO. Solo sirve de guarda: si el motor,
 * recalculado ahora, ya no propone ese número (llegó un pesaje nuevo, cambió el
 * objetivo…), no se aplica nada y se pide revisar.
 */
export async function resolveCalorieAdjustment(
  profileId: string,
  answer: { accept: boolean; expectedKcal: number },
  now: Date = new Date(),
  performance?: PerformanceAssessment | null,
): Promise<CalorieAdjustment> {
  const localDate = toLocalDate(now, DEFAULT_TIMEZONE);
  const input = await buildInput(profileId, localDate, performance, now);
  if (!input) throw new StaleAdjustmentError();
  const result = evaluateCalorieAdjustment(input);
  if (
    result.action !== "ADJUST" ||
    result.proposal === null ||
    result.proposal.kcal !== answer.expectedKcal
  ) {
    throw new StaleAdjustmentError();
  }
  const proposal = result.proposal;
  // La estimación del mantenimiento con la que se decidió, congelada: es parte
  // de la memoria metabólica (se puede comparar con las siguientes).
  const current = await getCurrentMaintenance(profileId, now);

  await persistCalorieAdjustment({
    estimate: energyEstimateRow(
      profileId,
      current.goalId,
      localDate,
      "ADJUSTMENT",
      current.maintenance,
      current.weightKg,
      current.isDeficit,
    ),
    profileId,
    localDate,
    now,
    accepted: answer.accept,
    decision: {
      algorithmVersion: CALORIE_ADJUSTMENT_VERSION,
      ruleId: result.ruleId,
      inputSnapshot: toJson(input),
      output: toJson(result),
      explanation: result.explanation,
    },
    recommendation: {
      title: result.title,
      body: result.explanation,
      payload: toJson({
        fromKcal: result.currentKcal,
        toKcal: proposal.kcal,
        deltaKcal: proposal.deltaKcal,
        reasonCode: result.reasonCode,
        confidence: result.confidence,
      }),
    },
    target: answer.accept
      ? {
          kcal: proposal.kcal,
          proteinG: proposal.proteinG,
          fatG: proposal.fatG,
          carbsG: proposal.carbsG,
        }
      : null,
  });

  return result;
}
