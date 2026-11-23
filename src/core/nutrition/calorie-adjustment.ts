import { analyzeBody } from "@/core/body";
import type { BodyAnalysis } from "@/core/body";
import { NUTRITION_CONFIG } from "@/core/config/nutrition-config";
import { addDays, diffDays } from "@/core/dates";
import {
  adherenceExplains,
  adherenceText,
  floorFor,
  kcalFmt,
  kgFmt,
  pctFmt,
  readAdherence,
  rebalanceMacros,
  type AdjustmentConfig,
  type AdjustmentReasonCode,
  type CalorieAdjustment,
  type CalorieAdjustmentInput,
  type DeficitPerformanceNumbers,
  type KcalDirection,
  type PaceReading,
  type PerformanceSnapshot,
  type ProposedTarget,
  CALORIE_ADJUSTMENT_VERSION,
  INSUFFICIENT_REASON,
} from "@/core/nutrition/adjustment-common";
import {
  evaluateGainAdjustment,
  evaluateMaintenanceAdjustment,
  evaluateRecompAdjustment,
} from "@/core/nutrition/adaptive-calories";
import type { BodyConfidence } from "@/core/body";

export type {
  AdherenceReading,
  AdjustmentPolicy,
  AdjustmentReasonCode,
  CalorieAdjustment,
  CalorieAdjustmentInput,
  DeficitPerformanceInput,
  DeficitPerformanceNumbers,
  KcalDirection,
  NutritionTargetSnapshot,
  PaceReading,
  PerformanceSnapshot,
  ProposedTarget,
} from "@/core/nutrition/adjustment-common";

/**
 * Ajuste calórico por tendencia de peso (docs/NUTRITION_ENGINE.md §5, versión
 * reducida). Función pura: `(input, config) → decisión`.
 *
 * QUÉ RESPONDE: "con lo que dice la báscula, ¿tu objetivo calórico sigue
 * sirviendo para el ritmo que elegiste?". Y si no, propone UN paso de 100 kcal.
 * Nunca lo aplica: el usuario acepta o no.
 *
 * QUÉ NO SABE, y lo dice: el registro de ingesta es opcional. Sin él no puede
 * distinguir "el objetivo es demasiado alto" de "no estás comiendo el
 * objetivo", así que un recorte nunca sale con confianza alta y su explicación
 * pide comprobar la ingesta antes de aceptar. Con registro suficiente se
 * aplica R2 (adherencia): no se toca un objetivo que no se está comiendo.
 * Pasos (R7a) y retención (R4b) siguen sin datos y no se aplican.
 *
 * POR ESTRATEGIA (v2, docs/CYCLES.md §4): este archivo conserva las reglas de
 * la definición (R0–R8) y despacha ganancia, mantenimiento y recomposición a
 * `adaptive-calories.ts`, pensadas para fases largas con ritmos pequeños.
 *
 * NUNCA POR UN DATO AISLADO: la tendencia sale de la regresión del motor
 * corporal (no de la última pesada), tiene que distinguirse del objetivo con su
 * intervalo de confianza, y tiene que repetirse en dos lecturas separadas una
 * semana. Una semana plana no basta.
 */

export { CALORIE_ADJUSTMENT_VERSION } from "@/core/nutrition/adjustment-common";

// ── Lectura de la tendencia ─────────────────────────────────────────────────

function readPace(
  analysis: BodyAnalysis,
  config: AdjustmentConfig,
): PaceReading | null {
  const { weight, goal } = analysis;
  if (
    weight.status === "INSUFFICIENT_DATA" ||
    weight.trend === null ||
    weight.windowDays === null ||
    goal === null ||
    goal.targetKgPerWeek === null ||
    goal.referenceWeightKg === null ||
    goal.targetKgPerWeek === 0
  ) {
    return null;
  }

  const cfg = config.calorieAdjustment;
  const target = goal.targetKgPerWeek;
  const { slopePerWeek, ciLowPerWeek, ciHighPerWeek } = weight.trend;
  const ratio = slopePerWeek / target;
  // Dividir por un objetivo negativo invierte el orden de los extremos.
  const boundA = ciLowPerWeek / target;
  const boundB = ciHighPerWeek / target;
  const fastest = Math.max(boundA, boundB);
  const slowest = Math.min(boundA, boundB);

  // R5: en pérdida, "excesivo" es más rápido que max(1 % del peso, 1,5 ×
  // objetivo); en ganancia, 1,5 × objetivo.
  const excessiveRatio =
    target < 0
      ? Math.max(
          cfg.excessiveRatio,
          ((cfg.excessiveLossPctOfWeight / 100) * goal.referenceWeightKg) /
            Math.abs(target),
        )
      : cfg.excessiveRatio;

  // "Confirmado" = el intervalo de confianza ENTERO queda del mismo lado del
  // objetivo. Un ratio bajo con un margen que todavía admite ir al ritmo no
  // es un estancamiento: es falta de datos.
  const pace: PaceReading["pace"] =
    ratio < cfg.stalledRatio
      ? fastest < 1
        ? "STALLED"
        : "UNCONFIRMED_SLOW"
      : ratio < cfg.onTrackRatio.min
        ? "SLOW"
        : ratio <= cfg.onTrackRatio.max
          ? "ON_TRACK"
          : ratio >= excessiveRatio
            ? slowest > 1
              ? "EXCESSIVE"
              : "UNCONFIRMED_FAST"
            : "FAST";

  return {
    localDate: analysis.todayLocalDate,
    observedKgPerWeek: slopePerWeek,
    ciLowKgPerWeek: ciLowPerWeek,
    ciHighKgPerWeek: ciHighPerWeek,
    targetKgPerWeek: target,
    ratio,
    fastestPlausibleRatio: fastest,
    slowestPlausibleRatio: slowest,
    windowDays: weight.windowDays,
    measurements: weight.measurementsInWindow,
    confidence: weight.confidence,
    pace,
  };
}

// ── R9: rendimiento que cae tras una descarga, en déficit ───────────────────

/**
 * Lo que R9 concluye, si aplica. `null` = la regla no tiene nada que decir y
 * mandan las reglas de la báscula.
 */
type DeficitPerformanceVerdict =
  | { kind: "FIRST_READING"; numbers: DeficitPerformanceNumbers }
  | { kind: "CONFIRMED"; numbers: DeficitPerformanceNumbers }
  | {
      kind: "ALREADY_RAISED";
      numbers: DeficitPerformanceNumbers;
      raisedOn: string;
    };

/**
 * R9. Las condiciones van TODAS juntas, y cada una cierra una explicación
 * alternativa a "te falta energía":
 *
 *  · definición de al menos `minDaysOnPhase` días: al principio el entreno
 *    oscila por glucógeno y agua, no por energía;
 *  · la báscula CONFIRMA que pierdes peso (todo el margen por debajo de cero):
 *    si no, no hay déficit que culpar —y si estás estancado, R7 pide lo
 *    contrario—;
 *  · el rendimiento está cayendo (motor de rendimiento: varias variantes en
 *    retroceso, nunca una sesión mala);
 *  · hiciste una descarga dentro de esta definición, terminó hace entre
 *    `minDaysSinceDeload` y `maxDaysSinceDeload` días y no lo ha arreglado:
 *    la fatiga acumulada, que es la explicación por defecto, ya se trató.
 *
 * Y, como toda regla del ajuste, se confirma en dos lecturas separadas
 * `confirmationLagDays`: la primera solo avisa.
 *
 * Una subida por descarga: si ya subiste las calorías después de esa descarga
 * y sigue cayendo, no se propone otro pellizco (sería trinquetear el déficit
 * hasta deshacerlo sin decirlo). Se dice, y la decisión de salir de la
 * definición es de la persona.
 */
function evaluateDeficitPerformance(
  input: CalorieAdjustmentInput,
  now: PaceReading,
  daysOnPhase: number,
  config: AdjustmentConfig,
): DeficitPerformanceVerdict | null {
  const perf = input.deficitPerformance;
  const goal = input.goal;
  if (!perf || goal === null) return null;
  const cfg = config.calorieAdjustment.deficitPerformance;

  if (daysOnPhase < cfg.minDaysOnPhase) return null;
  // Sin pérdida confirmada no hay déficit al que atribuir nada. Excesiva y
  // estancada tienen sus propias reglas (R5 ya sube; R7 pide bajar).
  if (!(now.ciHighKgPerWeek < 0)) return null;
  if (now.pace === "STALLED" || now.pace === "EXCESSIVE") return null;
  if (perf.now.trend !== "DECLINING") return null;

  const deload = perf.lastDeloadLocalDate;
  if (deload === null || deload < goal.startDate) return null;
  const daysSinceDeload = diffDays(deload, input.todayLocalDate);
  if (
    daysSinceDeload < cfg.minDaysSinceDeload ||
    daysSinceDeload > cfg.maxDaysSinceDeload
  ) {
    return null;
  }

  const snapshot = (p: PerformanceSnapshot) => ({
    judged: p.judged,
    declining: p.declining,
  });
  const numbers: DeficitPerformanceNumbers = {
    ...snapshot(perf.now),
    deloadLocalDate: deload,
    daysSinceDeload,
    weeksOnPhase: Math.floor(daysOnPhase / 7),
    weekAgo: perf.weekAgo ? snapshot(perf.weekAgo) : null,
  };

  const last = input.lastChange;
  if (last !== null && last.direction === "UP" && last.localDate > deload) {
    return { kind: "ALREADY_RAISED", numbers, raisedOn: last.localDate };
  }
  if (perf.weekAgo?.trend !== "DECLINING") {
    return { kind: "FIRST_READING", numbers };
  }
  return { kind: "CONFIRMED", numbers };
}

/** "3 de 7 ejercicios" */
const fallingTxt = (n: { declining: number; judged: number }) =>
  `${n.declining} de ${n.judged} ejercicios`;

/** La frase que ancla R9 en sus números: caída, descarga y semanas de déficit. */
function deficitPerformanceTxt(n: DeficitPerformanceNumbers): string {
  return `Pero tu rendimiento está cayendo (${fallingTxt(n)} van hacia atrás) y no es solo fatiga acumulada: hiciste una descarga que terminó hace ${n.daysSinceDeload} días y el rendimiento no ha vuelto. Llevas ${n.weeksOnPhase} semanas en déficit.`;
}

const HEURISTIC_TXT =
  "Es una sospecha, no un diagnóstico: el sueño y el estrés también hunden el rendimiento. Pero con la fatiga ya descartada por la descarga, lo más probable es que te falte energía para entrenar.";

// ── Motor ───────────────────────────────────────────────────────────────────

/**
 * Punto de entrada: elige la familia de reglas por el TIPO del objetivo.
 * La definición conserva R0–R8; el resto va a `adaptive-calories.ts`.
 */
export function evaluateCalorieAdjustment(
  input: CalorieAdjustmentInput,
  config: AdjustmentConfig = NUTRITION_CONFIG,
): CalorieAdjustment {
  const goal = input.goal;
  if (goal === null) {
    return {
      engineVersion: CALORIE_ADJUSTMENT_VERSION,
      policy: "NONE",
      ruleId: "NA",
      reasonCode: "NOT_APPLICABLE_GOAL",
      action: "HOLD",
      confidence: "LOW",
      title: "Sin ciclo activo",
      explanation:
        "No tienes un ciclo en marcha, así que no hay un ritmo con el que comparar tu peso. Empieza uno cuando quieras y el ajuste volverá a vigilarlo.",
      proposal: null,
      currentKcal: input.currentTarget?.kcal ?? null,
      floorKcal: null,
      daysOnPhase: null,
      now: null,
      weekAgo: null,
      insufficientDataReason: null,
      nextEligibleLocalDate: null,
      trackingStartLocalDate: null,
      adherence: null,
    };
  }
  switch (goal.type) {
    case "LEAN_GAIN":
      return evaluateGainAdjustment(input, config);
    case "MAINTENANCE":
      return evaluateMaintenanceAdjustment(input, config);
    case "RECOMP":
      return evaluateRecompAdjustment(input, config);
    case "FAT_LOSS":
      return evaluateLossAdjustment(input, config);
  }
}

/** Definición: reglas R0–R8 de docs/NUTRITION_ENGINE.md §5.1 (+ R2 con registro). */
export function evaluateLossAdjustment(
  input: CalorieAdjustmentInput,
  config: AdjustmentConfig = NUTRITION_CONFIG,
): CalorieAdjustment {
  const cfg = config.calorieAdjustment;
  const today = input.todayLocalDate;

  const base = {
    engineVersion: CALORIE_ADJUSTMENT_VERSION,
    policy: "LOSS" as const,
    trackingStartLocalDate: null,
    adherence: null,
    proposal: null,
    currentKcal: input.currentTarget?.kcal ?? null,
    floorKcal: null,
    daysOnPhase: null,
    now: null,
    weekAgo: null,
    insufficientDataReason: null,
    nextEligibleLocalDate: null,
  } satisfies Partial<CalorieAdjustment>;

  const hold = (
    ruleId: string,
    reasonCode: AdjustmentReasonCode,
    title: string,
    explanation: string,
    extra: Partial<CalorieAdjustment> = {},
  ): CalorieAdjustment => ({
    ...base,
    ruleId,
    reasonCode,
    action: "HOLD",
    confidence: "LOW",
    title,
    explanation,
    ...extra,
  });

  const goal = input.goal;
  if (goal === null || goal.weeklyRatePct === 0) {
    return hold(
      "NA",
      "NOT_APPLICABLE_GOAL",
      "Este ajuste es para fases de pérdida o ganancia",
      "Tu objetivo es mantener el peso: aquí la báscula es el dato menos importante y no hay un ritmo con el que comparar.",
    );
  }
  if (input.currentTarget === null) {
    return hold(
      "NA",
      "NO_TARGET",
      "No tienes objetivo calórico",
      "Sin un objetivo calórico vigente no hay nada que ajustar.",
    );
  }
  const current = input.currentTarget;

  const daysOnPhase = diffDays(goal.startDate, today);
  if (daysOnPhase < cfg.initialPhaseDays) {
    return hold(
      "R4a",
      "INITIAL_PHASE",
      "Demasiado pronto para ajustar",
      `Llevas ${daysOnPhase} días en esta fase. Las dos primeras semanas la báscula se mueve sobre todo por agua y glucógeno, no por grasa, así que no se ajusta nada hasta el día ${cfg.initialPhaseDays}.`,
      {
        daysOnPhase,
        nextEligibleLocalDate: addDays(goal.startDate, cfg.initialPhaseDays),
      },
    );
  }

  const analyze = (onDate: string) =>
    analyzeBody({
      measurements: input.measurements,
      todayLocalDate: onDate,
      goal,
      analysisStartLocalDate: goal.startDate,
    });

  const analysisNow = analyze(today);
  const now = readPace(analysisNow, config);
  const weekAgoDate = addDays(today, -cfg.confirmationLagDays);
  const weekAgo =
    diffDays(goal.startDate, weekAgoDate) >= cfg.initialPhaseDays
      ? readPace(analyze(weekAgoDate), config)
      : null;

  const refWeight =
    analysisNow.weight.latestEmaKg ??
    analysisNow.weight.latestKg ??
    goal.startWeightKg;
  const floorKcal = floorFor(input, refWeight, config);
  const ctx = { daysOnPhase, floorKcal, now, weekAgo };

  if (now === null) {
    const reason =
      INSUFFICIENT_REASON[analysisNow.weight.reasonCode] ??
      INSUFFICIENT_REASON.TOO_FEW_MEASUREMENTS;
    return hold(
      "R1",
      "INSUFFICIENT_DATA",
      "Necesito más pesajes para opinar",
      `${reason} Tienes ${analysisNow.weight.measurementsInWindow} en las últimas semanas. Pésate al menos 4 días por semana, en ayunas y después del baño: en una o dos semanas podré decirte si vas al ritmo.`,
      { ...ctx, insufficientDataReason: analysisNow.weight.reasonCode },
    );
  }

  const losing = now.targetKgPerWeek < 0;
  const observedTxt = `${kgFmt(now.observedKgPerWeek)} kg/semana`;
  const targetTxt = `${kgFmt(now.targetKgPerWeek)} kg/semana`;
  const marginTxt = `entre ${kgFmt(now.ciLowKgPerWeek)} y ${kgFmt(now.ciHighKgPerWeek)}`;
  const readingTxt = `Tu tendencia de los últimos ${now.windowDays} días (${now.measurements} pesajes) es ${observedTxt} (margen ${marginTxt}); tu objetivo es ${targetTxt}, así que vas al ${pctFmt(now.ratio)} del ritmo.`;
  const holdWith = (
    ruleId: string,
    reasonCode: AdjustmentReasonCode,
    title: string,
    tail: string,
    extra: Partial<CalorieAdjustment> = {},
  ) =>
    hold(ruleId, reasonCode, title, `${readingTxt} ${tail}`, {
      ...ctx,
      confidence: now.confidence,
      ...extra,
    });

  // ── ¿Hacia dónde habría que mover las kcal? ──
  let direction: KcalDirection;
  let adjustRule: string;
  let adjustCode: AdjustmentReasonCode;
  let stepKcal: number = cfg.stepKcal;

  // R9 va ANTES que las reglas de banda: con la báscula al ritmo, R6 diría
  // "no toques nada" justo cuando el entreno está pidiendo energía.
  const deficitPerf = evaluateDeficitPerformance(
    input,
    now,
    daysOnPhase,
    config,
  );
  if (deficitPerf?.kind === "FIRST_READING") {
    return holdWith(
      "R9",
      "DEFICIT_PERFORMANCE_FIRST_READING",
      "Tu rendimiento cae pese a la descarga",
      `${deficitPerformanceTxt(deficitPerf.numbers)} ${HEURISTIC_TXT} Nunca ajusto por una sola lectura: si dentro de ${cfg.confirmationLagDays} días sigue igual, te propondré subir ${cfg.deficitPerformance.stepKcal} kcal.`,
      {
        confidence: "LOW",
        nextEligibleLocalDate: addDays(today, cfg.confirmationLagDays),
        deficitPerformance: deficitPerf.numbers,
      },
    );
  }
  if (deficitPerf?.kind === "ALREADY_RAISED") {
    return holdWith(
      "R9c",
      "DEFICIT_PERFORMANCE_ALREADY_RAISED",
      "Ya subiste las calorías tras la descarga",
      `${deficitPerformanceTxt(deficitPerf.numbers)} Ya subiste las calorías hace ${diffDays(deficitPerf.raisedOn, today)} días, después de esa descarga, así que no te propongo otro pellizco: ir subiendo de poco en poco acabaría con el déficit sin decírtelo. Si el rendimiento sigue cayendo, plantéate cerrar la definición y pasar unas semanas a mantenimiento; eso lo decides tú, en Ciclo.`,
      { confidence: "LOW", deficitPerformance: deficitPerf.numbers },
    );
  }

  if (deficitPerf?.kind === "CONFIRMED") {
    direction = "UP";
    adjustRule = "R9b";
    adjustCode = "DEFICIT_PERFORMANCE_CONFIRMED";
    stepKcal = cfg.deficitPerformance.stepKcal;
  } else {
    switch (now.pace) {
      case "ON_TRACK":
        return holdWith(
          "R6",
          "ON_TRACK",
          "Vas al ritmo: no toques nada",
          "Está dentro de la banda buena (60–140 % del objetivo). Mantener es lo correcto.",
        );
      case "SLOW":
        return holdWith(
          "R6b",
          "SLIGHTLY_SLOW",
          "Algo lento, pero sin motivo para ajustar",
          "Un poco por debajo de la banda buena, no lo bastante para cambiar nada. Lo vigilo la semana que viene.",
        );
      case "FAST":
        return holdWith(
          "R8",
          "SLIGHTLY_FAST",
          losing
            ? "Vas algo más rápido de lo previsto"
            : "Subes algo más rápido de lo previsto",
          "No es suficiente para cambiar el objetivo. Si notas el entreno o la energía claramente peor, dímelo con un check-in.",
        );
      case "UNCONFIRMED_SLOW":
      case "UNCONFIRMED_FAST":
        return holdWith(
          "R1b",
          now.pace,
          now.pace === "UNCONFIRMED_SLOW"
            ? "Parece lento, pero aún no está claro"
            : "Parece rápido, pero aún no está claro",
          `Con los pesajes actuales el margen de error todavía admite que vayas a tu ritmo (${targetTxt}). Ajustar ahora sería reaccionar al ruido. Pesarte más a menudo estrecha ese margen.`,
        );
      case "STALLED":
        direction = losing ? "DOWN" : "UP";
        if (weekAgo?.pace !== "STALLED") {
          return holdWith(
            "R7",
            "STALLED_FIRST_WEEK",
            "Te has frenado: lo confirmo la semana que viene",
            `Es la primera lectura que lo dice con seguridad. Nunca ajusto por una sola semana: si dentro de ${cfg.confirmationLagDays} días sigue igual, te propondré ${losing ? "bajar" : "subir"} ${cfg.stepKcal} kcal.`,
            { nextEligibleLocalDate: addDays(today, cfg.confirmationLagDays) },
          );
        }
        adjustRule = "R7b";
        adjustCode = "STALLED_CONFIRMED";
        break;
      case "EXCESSIVE":
        direction = losing ? "UP" : "DOWN";
        if (weekAgo?.pace !== "EXCESSIVE") {
          return holdWith(
            "R5",
            "EXCESSIVE_FIRST_WEEK",
            losing ? "Estás bajando muy rápido" : "Estás subiendo muy rápido",
            `Si se repite dentro de ${cfg.confirmationLagDays} días, te propondré ${losing ? "subir" : "bajar"} ${cfg.stepKcal} kcal${losing ? " para proteger el músculo y el rendimiento" : " para que lo que ganes no sea sobre todo grasa"}.`,
            { nextEligibleLocalDate: addDays(today, cfg.confirmationLagDays) },
          );
        }
        adjustRule = "R5";
        adjustCode = "EXCESSIVE_CONFIRMED";
        break;
      default:
        // Las lecturas de banda son de mantenimiento y recomposición: `readPace`
        // nunca las produce aquí. Si llegaran, lo prudente es no tocar nada.
        return holdWith("R6", "ON_TRACK", "Sin cambios", "");
    }
  }

  // ── R2: adherencia. Solo con registro suficiente: sin datos no se presume
  // que la persona no come su objetivo, pero con datos no se ignora. ──
  const adherence = readAdherence(
    input,
    addDays(today, -(now.windowDays - 1)),
    today,
    config,
  );
  if (adherenceExplains(adherence, direction, config)) {
    return holdWith(
      "R2",
      "ADHERENCE_GAP",
      direction === "DOWN"
        ? "Antes de bajar: estás comiendo por encima del objetivo"
        : "Antes de subir: estás comiendo por debajo del objetivo",
      `${adherenceText(adherence!)} Cambiar el número no cambia lo que comes: acércate primero a tu objetivo actual y lo vuelvo a mirar.`,
      { adherence },
    );
  }

  // ── Enfriamientos (R3) ──
  if (input.lastChange !== null) {
    const since = diffDays(input.lastChange.localDate, today);
    const same = input.lastChange.direction === direction;
    const needed = same
      ? cfg.cooldownSameDirectionDays
      : cfg.cooldownAnyDirectionDays;
    if (since < needed) {
      return holdWith(
        "R3",
        "COOLDOWN",
        "Acabas de cambiar el objetivo: hay que darle tiempo",
        `Lo cambiaste hace ${since} días. Un cambio de calorías tarda unas dos semanas en verse en la tendencia, así que no vuelvo a tocarlo antes del ${addDays(input.lastChange.localDate, needed)}.`,
        { nextEligibleLocalDate: addDays(input.lastChange.localDate, needed) },
      );
    }
  }
  if (input.lastRejectedLocalDate !== null) {
    const since = diffDays(input.lastRejectedLocalDate, today);
    if (since < cfg.rejectionSnoozeDays) {
      const next = addDays(
        input.lastRejectedLocalDate,
        cfg.rejectionSnoozeDays,
      );
      return holdWith(
        "SNOOZE",
        "SNOOZED",
        "Dejaste la sugerencia para más adelante",
        `Hace ${since} días preferiste no cambiar nada. Volveré a mirarlo a partir del ${next}.`,
        { nextEligibleLocalDate: next },
      );
    }
  }

  // ── Propuesta ──
  let newKcal =
    direction === "DOWN" ? current.kcal - stepKcal : current.kcal + stepKcal;
  let clampedToFloor = false;
  if (direction === "DOWN") {
    if (current.kcal <= floorKcal) {
      return holdWith(
        "R0",
        "AT_FLOOR",
        "No voy a proponerte comer menos",
        `Ya estás en ${kcalFmt(current.kcal)} kcal, el mínimo que la app considera seguro para ti (${kcalFmt(floorKcal)} kcal). Bajar más no es la herramienta: moverte más o revisar la fase con un profesional sanitario sí puede serlo.`,
      );
    }
    if (newKcal < floorKcal) {
      newKcal = floorKcal;
      clampedToFloor = true;
    }
  }
  const macros = rebalanceMacros(current, newKcal, refWeight, config);
  const proposal: ProposedTarget = {
    kcal: newKcal,
    ...macros,
    deltaKcal: newKcal - current.kcal,
    direction,
    clampedToFloor,
  };

  // Lo que el cambio supone en la báscula, con la constante de §2 y su
  // imprecisión reconocida: es una orientación, no una promesa.
  const kgPerWeekShift =
    (Math.abs(proposal.deltaKcal) * 7) / config.kcalPerKgBodyweight;
  const verb = direction === "DOWN" ? "Bajar" : "Subir";
  const weekAgoTxt =
    weekAgo !== null
      ? `Hace una semana la lectura ya decía lo mismo (${kgFmt(weekAgo.observedKgPerWeek)} kg/semana).`
      : "";
  const why =
    deficitPerf?.kind === "CONFIRMED"
      ? `${deficitPerformanceTxt(deficitPerf.numbers)} Hace ${cfg.confirmationLagDays} días ya caía (${fallingTxt(deficitPerf.numbers.weekAgo!)}), así que no es una semana suelta. ${HEURISTIC_TXT}`
      : adjustCode === "STALLED_CONFIRMED"
        ? `Con ese margen, incluso en el mejor caso vas por debajo del objetivo, y no es una semana suelta. ${weekAgoTxt}`
        : `Con ese margen, incluso en el caso más lento vas por encima de lo previsto, y no es una semana suelta. ${weekAgoTxt}`;
  // R9: decir si con la subida sigues en déficit, solo cuando la tendencia
  // lo respalda; si no, no se promete nada.
  const stillLosing = now.observedKgPerWeek + kgPerWeekShift < 0;
  const deficitTail =
    deficitPerf?.kind === "CONFIRMED"
      ? stillLosing
        ? ` Con tu tendencia actual seguirías en déficit, solo algo más despacio: la definición no se rompe, se le da al entreno lo que pide. Los carbohidratos son lo que alimenta el entrenamiento.`
        : ` Los carbohidratos son lo que alimenta el entrenamiento.`
      : "";
  const effect = `${verb} ${kcalFmt(Math.abs(proposal.deltaKcal))} kcal al día equivale a unos ${kgFmt(kgPerWeekShift)} kg/semana ${direction === "DOWN" ? "más de pérdida" : "menos de pérdida"}, saliendo todo de los carbohidratos: la proteína (${proposal.proteinG} g) y la grasa (${proposal.fatG} g) se quedan como están.${deficitTail}`;
  const effectGain = `${verb} ${kcalFmt(Math.abs(proposal.deltaKcal))} kcal al día equivale a unos ${kgFmt(kgPerWeekShift)} kg/semana ${direction === "UP" ? "más de ganancia" : "menos de ganancia"}, ajustando solo los carbohidratos.`;
  const floorTxt = clampedToFloor
    ? ` El paso se ha recortado para no bajar de tu mínimo de seguridad (${kcalFmt(floorKcal)} kcal).`
    : "";
  const adherenceTxt =
    adherence !== null
      ? ` Tu registro confirma que comes alrededor de tu objetivo (${kcalFmt(adherence.meanIntakeKcal)} kcal de media).`
      : direction === "DOWN" && losing
        ? ` Antes de aceptar: esto supone que de verdad estás comiendo unas ${kcalFmt(current.kcal)} kcal de media. Si te estás pasando algunos días, bajar el número no cambia nada; ajusta primero lo que comes.`
        : "";

  // Confianza: sin registro de ingesta nunca HIGH; MEDIUM solo si las dos
  // lecturas son al menos de precisión media. Con registro que confirma la
  // adherencia, HIGH si las dos lecturas lo son.
  // R9 es una heurística: como mucho MEDIUM, y solo si la báscula que
  // confirma el déficit es al menos de precisión media.
  const rank = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;
  const minRank =
    weekAgo !== null && deficitPerf?.kind !== "CONFIRMED"
      ? Math.min(rank[now.confidence], rank[weekAgo.confidence])
      : Math.min(rank[now.confidence], 1);
  const confidence: BodyConfidence =
    adherence !== null && minRank === 2
      ? "HIGH"
      : minRank >= 1
        ? "MEDIUM"
        : "LOW";

  return {
    ...base,
    ...ctx,
    ruleId: adjustRule,
    reasonCode: adjustCode,
    action: "ADJUST",
    confidence,
    title: `${verb} a ${kcalFmt(newKcal)} kcal`,
    explanation: `${readingTxt} ${why} ${losing ? effect : effectGain}${floorTxt}${adherenceTxt}`,
    proposal,
    adherence,
    ...(deficitPerf?.kind === "CONFIRMED"
      ? { deficitPerformance: deficitPerf.numbers }
      : {}),
  };
}

/**
 * Aviso corto para la tarjeta de recuperación de `/train` cuando R9 tiene algo
 * que decir. El rendimiento se mira ahí, así que es ahí donde la persona tiene
 * que enterarse de que la caída puede no ser fatiga. La decisión sigue en
 * `/progress` (tarjeta Calorías): esto solo avisa y remite.
 *
 * `null` = R9 no se ha disparado y la tarjeta no dice nada de nutrición.
 */
export function deficitPerformanceHint(
  adjustment: CalorieAdjustment | null,
): string | null {
  const n = adjustment?.deficitPerformance;
  if (!adjustment || !n) return null;
  const facts = `Tu descarga terminó hace ${n.daysSinceDeload} días y el rendimiento sigue cayendo (${fallingTxt(n)} van hacia atrás) tras ${n.weeksOnPhase} semanas en déficit. Puede que no sea fatiga sino falta de energía, aunque el sueño y el estrés también influyen.`;
  switch (adjustment.reasonCode) {
    case "DEFICIT_PERFORMANCE_FIRST_READING":
      return `${facts} Si la semana que viene sigue igual, te propondré subir calorías en Progreso.`;
    case "DEFICIT_PERFORMANCE_CONFIRMED":
      return adjustment.proposal
        ? `${facts} En Progreso tienes una propuesta para subir a ${kcalFmt(adjustment.proposal.kcal)} kcal: tú decides.`
        : null;
    case "DEFICIT_PERFORMANCE_ALREADY_RAISED":
      return `${facts} Ya subiste las calorías después de la descarga: si sigue cayendo, valora cerrar la definición.`;
    default:
      // R2, R3 o "ahora no" pueden frenar la propuesta de R9b: la tarjeta de
      // Calorías explica por qué, y aquí no se repite.
      return null;
  }
}
