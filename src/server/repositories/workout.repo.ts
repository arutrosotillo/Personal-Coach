import { PROGRESSION } from "@/core/config/training-config";
import {
  addDays,
  DEFAULT_TIMEZONE,
  isoWeekOf,
  toLocalDate,
  weekIndexSince,
} from "@/core/dates";
import { EQUIPMENT_CHANGE } from "@/core/config/training-config";
import { loadSegmentOn, splitBySegment } from "@/core/training/equipment";
import { PainArea } from "@/core/enums";
import { effectivePlannedSets } from "@/core/training/pain-skip";
import type { LastPainSkip } from "@/core/training/veto";
import { prisma } from "@/server/db";
import { listEquipmentChangePoints } from "@/server/repositories/equipment-change.repo";

export interface VariantExposureRow {
  setNumber: number;
  weightKg: number;
  reps: number;
  rir: number | null;
}

export interface VariantExposure {
  localDate: string;
  sets: VariantExposureRow[];
}

/**
 * Contexto histórico de una variante: la última exposición (contexto "última
 * vez", que va al cliente) y las últimas `PROGRESSION.HISTORY_WINDOW`
 * exposiciones de la MÁS ANTIGUA a la MÁS RECIENTE (memoria mínima del motor,
 * solo servidor).
 *
 * Una sesión aporta como mucho UNA exposición. Si la misma variante aparece
 * dos veces el mismo día (p. ej. serie principal + back-off), se toma la de
 * menor `ordinal`: es lo comparable entre sesiones, y mezclar ambas daría un
 * peso de referencia sin sentido.
 */
export interface LastComparable {
  localDate: string;
  sets: VariantExposureRow[];
  exposures: VariantExposure[];
}

/**
 * La variante se hace con OTRO equipamiento desde `sinceLocalDate` (cambio de
 * gimnasio). `lastTime` y el motor solo ven ese tramo; la última vez con la
 * máquina anterior viaja aquí, para ENSEÑARLA aparte, nunca para comparar.
 */
export interface ExerciseEquipmentChange {
  sinceLocalDate: string;
  /** Exposiciones con el equipamiento nuevo (sin contar la sesión en curso). */
  comparableExposures: number;
  /** Aún sin `EQUIPMENT_CHANGE.CALIBRATION_EXPOSURES` exposiciones con él. */
  calibrating: boolean;
  previous: VariantExposure | null;
}

interface VariantRecent {
  lastTime: LastComparable | null;
  equipmentChange: ExerciseEquipmentChange | null;
}

/**
 * Para cada variante, los sets de TRABAJO (WORKING, completados) de sus últimas
 * sesiones COMPLETED anteriores a `excludeSessionId`. Una sola query + agrupación
 * en memoria (evita el N+1 de pedir el historial por ejercicio). Ignora WARMUP
 * y sesiones no completadas: es el contexto "última vez" y la base del motor de
 * progresión, que nunca deben contar calentamientos.
 */
async function recentWorkingSetsForVariants(
  profileId: string,
  variantIds: string[],
  excludeSessionId: string,
  /** Día de la sesión: decide qué cambio de equipamiento está en vigor. */
  onLocalDate: string,
): Promise<Map<string, VariantRecent>> {
  const result = new Map<string, VariantRecent>();
  if (variantIds.length === 0) return result;
  const changePoints = await listEquipmentChangePoints(profileId, variantIds);

  // Todos los sets WORKING de sesiones COMPLETED del perfil (salvo la actual)
  // para estas variantes, del día más reciente al más antiguo. Se ordena por
  // `localDate` (día del usuario; el feature entero se ancla a él, no a la marca
  // de auditoría `completedAt`), con desempates estables.
  const rows = await prisma.setLog.findMany({
    where: {
      exerciseVariantId: { in: variantIds },
      setType: "WORKING",
      completed: true,
      reps: { gt: 0 },
      workoutExercise: {
        sessionId: { not: excludeSessionId },
        // Un ejercicio cortado por molestias no es una exposición: dos series
        // en vez de cuatro porque dolía el codo no dicen nada de tu fuerza, y
        // el motor las leía como "sesión incompleta" o como un bajón.
        painSkipArea: null,
        session: {
          status: "COMPLETED",
          mesocycle: { program: { profileId } },
        },
      },
    },
    orderBy: [
      { localDate: "desc" },
      { completedAt: "desc" },
      { setNumber: "asc" },
    ],
    select: {
      exerciseVariantId: true,
      localDate: true,
      setNumber: true,
      weightKg: true,
      reps: true,
      rir: true,
      workoutExercise: {
        select: { sessionId: true, id: true, ordinal: true },
      },
    },
  });

  // Agrupa por variante → sesión → workoutExercise, conservando el orden de la
  // query (sesión más reciente primero).
  interface Slot extends VariantExposure {
    ordinal: number;
  }
  const byVariant = new Map<string, Map<string, Map<string, Slot>>>();
  for (const r of rows) {
    const { sessionId, id: weId, ordinal } = r.workoutExercise;
    let sessions = byVariant.get(r.exerciseVariantId);
    if (!sessions) {
      sessions = new Map();
      byVariant.set(r.exerciseVariantId, sessions);
    }
    let slots = sessions.get(sessionId);
    if (!slots) {
      slots = new Map<string, Slot>();
      sessions.set(sessionId, slots);
    }
    let slot = slots.get(weId);
    if (!slot) {
      slot = { localDate: r.localDate, ordinal, sets: [] };
      slots.set(weId, slot);
    }
    slot.sets.push({
      setNumber: r.setNumber,
      weightKg: r.weightKg,
      reps: r.reps,
      rir: r.rir,
    });
  }

  for (const [variantId, sessions] of byVariant) {
    // Una exposición por sesión: la del `ordinal` más bajo (trabajo principal).
    const ordered: VariantExposure[] = [];
    for (const slots of sessions.values()) {
      const chosen = [...slots.values()].sort(
        (a, b) => a.ordinal - b.ordinal,
      )[0];
      if (!chosen) continue;
      chosen.sets.sort((a, b) => a.setNumber - b.setNumber);
      ordered.push({ localDate: chosen.localDate, sets: chosen.sets });
    }
    // Solo el tramo de equipamiento vigente se compara (ver
    // `src/core/training/equipment.ts`). `ordered` va de la más reciente a la
    // más antigua, y el reparto conserva ese orden.
    const segment = loadSegmentOn(changePoints, variantId, onLocalDate);
    const { comparable, previous } = splitBySegment(ordered, segment);
    const last = comparable[0];
    result.set(variantId, {
      lastTime: last
        ? {
            localDate: last.localDate,
            sets: last.sets,
            // De la más antigua a la más reciente, acotado a la ventana del motor.
            exposures: comparable
              .slice(0, PROGRESSION.HISTORY_WINDOW)
              .reverse(),
          }
        : null,
      equipmentChange: segment.since
        ? {
            sinceLocalDate: segment.since,
            comparableExposures: comparable.length,
            calibrating:
              comparable.length < EQUIPMENT_CHANGE.CALIBRATION_EXPOSURES,
            previous: previous[0] ?? null,
          }
        : null,
    });
  }
  // Una variante con un cambio vigente y SIN historial todavía también tiene
  // que saberlo: si no, el motor diría "primera vez con este ejercicio".
  for (const variantId of variantIds) {
    if (result.has(variantId)) continue;
    const segment = loadSegmentOn(changePoints, variantId, onLocalDate);
    if (segment.since === null) continue;
    result.set(variantId, {
      lastTime: null,
      equipmentChange: {
        sinceLocalDate: segment.since,
        comparableExposures: 0,
        calibrating: true,
        previous: null,
      },
    });
  }
  return result;
}

/**
 * Variantes que la ÚLTIMA vez que tocaban se saltaron por molestias. Si después
 * se hicieron sin problema, no aparecen: la marca se apaga sola.
 */
async function lastPainSkips(
  profileId: string,
  variantIds: string[],
  excludeSessionId: string,
): Promise<Map<string, LastPainSkip>> {
  const out = new Map<string, LastPainSkip>();
  if (variantIds.length === 0) return out;
  const rows = await prisma.workoutExercise.findMany({
    where: {
      exerciseVariantId: { in: variantIds },
      sessionId: { not: excludeSessionId },
      session: {
        status: "COMPLETED",
        mesocycle: { program: { profileId } },
      },
      // Ni marcado ni con series: no se hizo y no se sabe por qué. No cuenta
      // como "volvió a hacerlo".
      OR: [{ painSkipArea: { not: null } }, { setLogs: { some: {} } }],
    },
    orderBy: [
      { session: { localDate: "desc" } },
      { session: { finishedAt: "desc" } },
      { ordinal: "asc" },
    ],
    distinct: ["exerciseVariantId"],
    select: {
      exerciseVariantId: true,
      painSkipArea: true,
      session: { select: { localDate: true } },
    },
  });
  for (const row of rows) {
    const area = parsePainArea(row.painSkipArea);
    if (area === null) continue;
    out.set(row.exerciseVariantId, { localDate: row.session.localDate, area });
  }
  return out;
}

/** La columna es `String`: un valor que no se reconozca sigue siendo una molestia. */
export function parsePainArea(value: string | null): PainArea | null {
  if (value === null) return null;
  const parsed = PainArea.safeParse(value);
  return parsed.success ? parsed.data : "OTHER";
}

export interface ExecutionExercise {
  id: string;
  ordinal: number;
  exerciseId: string;
  exerciseName: string;
  /**
   * Cómo se hace el ejercicio, del catálogo COMPARTIDO. No confundir con
   * `note`: esto lo lee todo el mundo y lo escribe el catálogo; la nota es
   * privada y la escribe quien entrena.
   */
  instructions: string | null;
  variantId: string;
  /**
   * Nota personal de ESTE perfil sobre ESTA VARIANTE; `null` si no hay. Cuelga
   * de la variante, no del ejercicio: "con el bloque azul en la espalda" es
   * verdad en el press inclinado en máquina y mentira con mancuernas.
   */
  note: string | null;
  variantName: string;
  equipment: string;
  plannedSets: number;
  /** Saltado por molestias en ESTA sesión, y en qué zona. */
  painSkipArea: PainArea | null;
  /** La última vez que tocaba se saltó por molestias; `null` si no. */
  lastPainSkip: LastPainSkip | null;
  repRangeMin: number;
  repRangeMax: number;
  targetRir: number;
  /** Extremo inferior si el objetivo es un rango ("RIR 1–2"); si no, `null`. */
  targetRirMin: number | null;
  restSeconds: number;
  loadStepKg: number;
  setLogs: Array<{
    setNumber: number;
    weightKg: number;
    reps: number;
    rir: number | null;
  }>;
  lastTime: LastComparable | null;
  equipmentChange: ExerciseEquipmentChange | null;
}

/** Vista de la sesión SIN los datos que solo necesita el servidor. */
export type ClientExecutionExercise = Omit<ExecutionExercise, "lastTime"> & {
  lastTime: Omit<LastComparable, "exposures"> | null;
};
export type ClientExecutionSession = Omit<ExecutionSession, "exercises"> & {
  exercises: ClientExecutionExercise[];
};

/**
 * Quita del payload lo que el cliente no usa: las exposiciones históricas solo
 * alimentan al motor de progresión, que corre en el servidor.
 */
export function toClientSession(
  session: ExecutionSession,
): ClientExecutionSession {
  return {
    ...session,
    exercises: session.exercises.map((exercise) => ({
      ...exercise,
      lastTime: exercise.lastTime
        ? {
            localDate: exercise.lastTime.localDate,
            sets: exercise.lastTime.sets,
          }
        : null,
    })),
  };
}

export interface ExecutionSession {
  id: string;
  templateName: string;
  weekNumber: number;
  localDate: string;
  status: string;
  exercises: ExecutionExercise[];
}

/** Datos completos para la pantalla de ejecución, incluida la "última vez". */
export async function getExecutionSession(
  profileId: string,
  sessionId: string,
): Promise<ExecutionSession | null> {
  const session = await prisma.workoutSession.findFirst({
    where: { id: sessionId, mesocycle: { program: { profileId } } },
    include: {
      template: true,
      exercises: {
        orderBy: { ordinal: "asc" },
        include: {
          exerciseVariant: {
            include: {
              exercise: true,
              // La nota se filtra por perfil: el catálogo es compartido, la
              // nota no.
              notes: { where: { profileId }, select: { text: true } },
            },
          },
          setLogs: { orderBy: { setNumber: "asc" } },
        },
      },
    },
  });
  if (!session) return null;

  const variantIds = session.exercises.map((we) => we.exerciseVariantId);
  const [lastByVariant, painSkips] = await Promise.all([
    recentWorkingSetsForVariants(
      profileId,
      variantIds,
      session.id,
      session.localDate,
    ),
    lastPainSkips(profileId, variantIds, session.id),
  ]);

  const exercises: ExecutionExercise[] = session.exercises.map((we) => ({
    id: we.id,
    ordinal: we.ordinal,
    exerciseId: we.exerciseVariant.exerciseId,
    exerciseName: we.exerciseVariant.exercise.name,
    instructions: we.exerciseVariant.exercise.instructions,
    variantId: we.exerciseVariantId,
    note: we.exerciseVariant.notes[0]?.text ?? null,
    variantName: we.exerciseVariant.name,
    equipment: we.exerciseVariant.equipment,
    plannedSets: we.plannedSets,
    painSkipArea: parsePainArea(we.painSkipArea),
    lastPainSkip: painSkips.get(we.exerciseVariantId) ?? null,
    repRangeMin: we.repRangeMin,
    repRangeMax: we.repRangeMax,
    targetRir: we.targetRir,
    targetRirMin: we.targetRirMin,
    restSeconds: we.restSeconds,
    loadStepKg: we.exerciseVariant.loadStepKg,
    setLogs: we.setLogs.map((s) => ({
      setNumber: s.setNumber,
      weightKg: s.weightKg,
      reps: s.reps,
      rir: s.rir,
    })),
    lastTime: lastByVariant.get(we.exerciseVariantId)?.lastTime ?? null,
    equipmentChange:
      lastByVariant.get(we.exerciseVariantId)?.equipmentChange ?? null,
  }));

  return {
    id: session.id,
    templateName: session.template?.name ?? "Sesión",
    weekNumber: session.weekNumber,
    localDate: session.localDate,
    status: session.status,
    exercises,
  };
}

/**
 * La sesión que SALDRÍA de una plantilla, sin crearla.
 *
 * Es el mismo objeto que consume `buildSuggestions`, construido desde
 * `TemplateExercise` en vez de desde un `WorkoutSession` ya creado. Existe por
 * dos motivos, y los dos importan:
 *
 *  · **Offline.** Los objetivos de la próxima sesión se calculaban al ABRIR la
 *    pantalla de ejecución, o sea después de un `startSessionAction` que
 *    necesita cobertura. Con esto, `/train` —que el service worker sí cachea—
 *    ya lleva impresos el peso y las repeticiones de cada ejercicio, así que
 *    entrar al gimnasio sin cobertura y saber qué te toca deja de depender de
 *    la red.
 *  · **Auditoría.** Permite preguntarle al motor "¿qué me vas a mandar la
 *    semana que viene?" sin escribir una fila.
 *
 * No persiste NADA. El `id` va vacío a propósito: esto no es una sesión.
 */
export async function previewTemplateSession(
  profileId: string,
  templateId: string,
  onLocalDate: string,
): Promise<ExecutionSession | null> {
  const template = await prisma.workoutTemplate.findFirst({
    where: {
      id: templateId,
      deletedAt: null,
      mesocycle: { program: { profileId } },
    },
    include: {
      exercises: {
        orderBy: { ordinal: "asc" },
        include: {
          exerciseVariant: {
            include: {
              exercise: true,
              notes: { where: { profileId }, select: { text: true } },
            },
          },
        },
      },
    },
  });
  if (!template || template.exercises.length === 0) return null;

  // Sin sesión que excluir: se mira TODO el historial completado del perfil.
  const variantIds = template.exercises.map((te) => te.exerciseVariantId);
  const [lastByVariant, painSkips] = await Promise.all([
    recentWorkingSetsForVariants(profileId, variantIds, "", onLocalDate),
    lastPainSkips(profileId, variantIds, ""),
  ]);

  return {
    id: "",
    templateName: template.name,
    weekNumber: 0,
    localDate: onLocalDate,
    status: "PREVIEW",
    exercises: template.exercises.map((te) => ({
      id: te.id,
      ordinal: te.ordinal,
      exerciseId: te.exerciseVariant.exerciseId,
      exerciseName: te.exerciseVariant.exercise.name,
      instructions: te.exerciseVariant.exercise.instructions,
      variantId: te.exerciseVariantId,
      note: te.exerciseVariant.notes[0]?.text ?? null,
      variantName: te.exerciseVariant.name,
      equipment: te.exerciseVariant.equipment,
      plannedSets: te.baseSets,
      painSkipArea: null,
      lastPainSkip: painSkips.get(te.exerciseVariantId) ?? null,
      repRangeMin: te.repRangeMin,
      repRangeMax: te.repRangeMax,
      targetRir: te.targetRir,
      targetRirMin: te.targetRirMin,
      restSeconds: te.restSeconds,
      loadStepKg: te.exerciseVariant.loadStepKg,
      setLogs: [],
      lastTime: lastByVariant.get(te.exerciseVariantId)?.lastTime ?? null,
      equipmentChange:
        lastByVariant.get(te.exerciseVariantId)?.equipmentChange ?? null,
    })),
  };
}

/** Plantillas de la semana actual + qué se ha completado (pantalla "hoy"). */
export async function getTodayOverview(
  profileId: string,
  now: Date = new Date(),
) {
  const todayLocalDate = toLocalDate(now, DEFAULT_TIMEZONE);
  const program = await prisma.trainingProgram.findFirst({
    where: { profileId, isActive: true, deletedAt: null },
    orderBy: { createdAt: "desc" },
    include: {
      mesocycles: {
        orderBy: { ordinal: "asc" },
        take: 1,
        include: {
          templates: {
            where: { deletedAt: null },
            orderBy: { ordinal: "asc" },
            include: { _count: { select: { exercises: true } } },
          },
        },
      },
    },
  });
  const mesocycle = program?.mesocycles[0];
  if (!program || !mesocycle) return null;

  // La semana se deriva de las FECHAS. `Mesocycle.currentWeek` no lo incrementa
  // nadie, así que valía 1 para siempre: la app decía "Semana 1 de 6" el día 60
  // y, peor, contaba como "hechas esta semana" TODAS las sesiones de la
  // historia (todas se guardaban con `weekNumber: 1`). A partir del octavo día
  // eso dejaba "¡Semana completada!" fijo en pantalla y "Hoy toca" no volvía a
  // proponer nada nunca más.
  const first = await prisma.workoutSession.findFirst({
    where: { mesocycleId: mesocycle.id, status: "COMPLETED" },
    orderBy: { localDate: "asc" },
    select: { localDate: true },
  });
  const weekNumber = weekIndexSince(
    first?.localDate ?? todayLocalDate,
    todayLocalDate,
  );
  const completedThisWeek = await prisma.workoutSession.findMany({
    where: {
      mesocycleId: mesocycle.id,
      status: "COMPLETED",
      localDate: { gte: isoWeekOf(todayLocalDate).weekStartDate },
    },
    select: { templateId: true },
  });
  const doneTemplateIds = new Set(completedThisWeek.map((s) => s.templateId));

  const active = await getActiveSessionSummary(profileId);

  const templates = mesocycle.templates.map((t) => ({
    id: t.id,
    name: t.name,
    ordinal: t.ordinal,
    exerciseCount: t._count.exercises,
    done: doneTemplateIds.has(t.id),
  }));

  // Cuándo empieza la SIGUIENTE semana y con qué día. La semana se deriva del
  // calendario ISO, así que al completar los días de esta semana no hay nada
  // que "generar": el lunes vuelven a estar todos pendientes. Pero eso solo lo
  // sabía el código; en pantalla, terminar la semana dejaba un "Puedes repetir
  // cualquiera" que no responde a "¿y ahora qué hago?".
  const nextWeekStartDate = addDays(isoWeekOf(todayLocalDate).weekStartDate, 7);

  return {
    programName: program.name,
    weekNumber,
    weeksPlanned: mesocycle.weeksPlanned,
    templates,
    active,
    nextWeekStartDate,
    nextWeekNumber: weekIndexSince(
      first?.localDate ?? todayLocalDate,
      nextWeekStartDate,
    ),
    /** El día con el que arrancará la semana que viene (el primero del split). */
    nextWeekTemplate: templates[0] ?? null,
  };
}

async function getActiveSessionSummary(profileId: string) {
  const s = await prisma.workoutSession.findFirst({
    where: { status: "IN_PROGRESS", mesocycle: { program: { profileId } } },
    orderBy: { startedAt: "desc" },
    include: {
      template: true,
      exercises: { include: { _count: { select: { setLogs: true } } } },
    },
  });
  if (!s) return null;
  const totalSets = s.exercises.reduce(
    (a, e) =>
      a +
      effectivePlannedSets({
        plannedSets: e.plannedSets,
        loggedSets: e._count.setLogs,
        painSkipArea: parsePainArea(e.painSkipArea),
      }),
    0,
  );
  const doneSets = s.exercises.reduce((a, e) => a + e._count.setLogs, 0);
  return {
    id: s.id,
    templateName: s.template?.name ?? "Sesión",
    doneSets,
    totalSets,
  };
}

/** Historial de sesiones completadas (excluye descartadas/ABORTED). */
export async function listCompletedSessions(profileId: string) {
  const sessions = await prisma.workoutSession.findMany({
    where: { status: "COMPLETED", mesocycle: { program: { profileId } } },
    orderBy: { finishedAt: "desc" },
    include: {
      template: true,
      exercises: { include: { _count: { select: { setLogs: true } } } },
    },
  });
  return sessions.map((s) => ({
    id: s.id,
    templateName: s.template?.name ?? "Sesión",
    localDate: s.localDate,
    weekNumber: s.weekNumber,
    /** Sesión de descarga: menos series a propósito, no un día flojo. */
    deload: s.weekKind === "DELOAD",
    durationMin:
      s.startedAt && s.finishedAt
        ? Math.round((s.finishedAt.getTime() - s.startedAt.getTime()) / 60000)
        : null,
    totalSets: s.exercises.reduce((a, e) => a + e._count.setLogs, 0),
    /** Ejercicios saltados por molestias: una sesión corta con motivo. */
    painSkipped: s.exercises.filter((e) => e.painSkipArea !== null).length,
  }));
}

export interface CompletedSessionExercise {
  id: string;
  exerciseName: string;
  variantName: string;
  plannedSets: number;
  painSkipArea: PainArea | null;
  sets: VariantExposureRow[];
}

export interface CompletedSessionDetail {
  id: string;
  templateName: string;
  localDate: string;
  deload: boolean;
  durationMin: number | null;
  notes: string | null;
  exercises: CompletedSessionExercise[];
}

/** Una sesión terminada, ejercicio a ejercicio (detalle del historial). */
export async function getCompletedSession(
  profileId: string,
  sessionId: string,
): Promise<CompletedSessionDetail | null> {
  const s = await prisma.workoutSession.findFirst({
    where: {
      id: sessionId,
      status: "COMPLETED",
      mesocycle: { program: { profileId } },
    },
    include: {
      template: { select: { name: true } },
      exercises: {
        orderBy: { ordinal: "asc" },
        include: {
          exerciseVariant: {
            select: { name: true, exercise: { select: { name: true } } },
          },
          setLogs: { orderBy: { setNumber: "asc" } },
        },
      },
    },
  });
  if (!s) return null;
  return {
    id: s.id,
    templateName: s.template?.name ?? "Sesión",
    localDate: s.localDate,
    deload: s.weekKind === "DELOAD",
    durationMin:
      s.startedAt && s.finishedAt
        ? Math.round((s.finishedAt.getTime() - s.startedAt.getTime()) / 60000)
        : null,
    notes: s.notes,
    exercises: s.exercises.map((we) => ({
      id: we.id,
      exerciseName: we.exerciseVariant.exercise.name,
      variantName: we.exerciseVariant.name,
      plannedSets: we.plannedSets,
      painSkipArea: parsePainArea(we.painSkipArea),
      sets: we.setLogs.map((l) => ({
        setNumber: l.setNumber,
        weightKg: l.weightKg,
        reps: l.reps,
        rir: l.rir,
      })),
    })),
  };
}

export interface VariantHistorySession {
  localDate: string;
  sets: Array<{
    weightKg: number;
    reps: number;
    rir: number | null;
    estimated1Rm: number | null;
  }>;
}

/**
 * Historial de TRABAJO de una variante (sesiones COMPLETED del perfil), de la
 * más antigua a la más reciente y opcionalmente desde `sinceLocalDate`. Base
 * on-demand del mini-historial: mejor set, e1RM~ y tendencia se calculan en
 * `src/core/training/history.ts` a partir de esto. Sin persistir agregados.
 */
export async function getVariantHistory(
  profileId: string,
  variantId: string,
  sinceLocalDate?: string,
): Promise<VariantHistorySession[]> {
  const rows = await prisma.setLog.findMany({
    where: {
      exerciseVariantId: variantId,
      setType: "WORKING",
      completed: true,
      reps: { gt: 0 },
      ...(sinceLocalDate ? { localDate: { gte: sinceLocalDate } } : {}),
      workoutExercise: {
        session: {
          status: "COMPLETED",
          mesocycle: { program: { profileId } },
        },
      },
    },
    orderBy: [
      { localDate: "asc" },
      { completedAt: "asc" },
      { setNumber: "asc" },
    ],
    select: {
      localDate: true,
      weightKg: true,
      reps: true,
      rir: true,
      estimated1Rm: true,
      workoutExercise: { select: { sessionId: true } },
    },
  });

  // Agrupa por SESIÓN (sessionId): una variante repetida en la misma sesión es
  // una sola entrada de historial, no dos.
  const bySession = new Map<string, VariantHistorySession>();
  const order: string[] = [];
  for (const r of rows) {
    const sessionId = r.workoutExercise.sessionId;
    let entry = bySession.get(sessionId);
    if (!entry) {
      entry = { localDate: r.localDate, sets: [] };
      bySession.set(sessionId, entry);
      order.push(sessionId);
    }
    entry.sets.push({
      weightKg: r.weightKg,
      reps: r.reps,
      rir: r.rir,
      estimated1Rm: r.estimated1Rm,
    });
  }
  return order.map((id) => bySession.get(id)!);
}
