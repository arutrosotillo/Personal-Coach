import { PAIN_SKIP } from "@/core/config/training-config";
import { addDays } from "@/core/dates";
import type { PainArea } from "@/core/enums";

/**
 * Ejercicios saltados por molestias.
 *
 * Un ejercicio que no se hace porque duele no es un ejercicio abandonado, y la
 * app no sabía distinguirlos: bajaba la adherencia de la sesión, sumaba a la
 * señal de "sesiones acortadas" y, al volver, proponía subir la carga como si
 * nada. Aquí vive lo único que cambia con la marca; los motores de fatiga y
 * progresión siguen siendo los mismos.
 */

/** Nombre de la zona para la interfaz ("Codo") y dentro de una frase ("el codo"). */
export const PAIN_AREA_TEXT: Record<
  PainArea,
  { label: string; inSentence: string }
> = {
  SHOULDER: { label: "Hombro", inSentence: "el hombro" },
  ELBOW: { label: "Codo", inSentence: "el codo" },
  WRIST: { label: "Muñeca", inSentence: "la muñeca" },
  NECK: { label: "Cuello", inSentence: "el cuello" },
  UPPER_BACK: { label: "Espalda alta", inSentence: "la espalda alta" },
  LOWER_BACK: { label: "Lumbar", inSentence: "la zona lumbar" },
  HIP: { label: "Cadera", inSentence: "la cadera" },
  KNEE: { label: "Rodilla", inSentence: "la rodilla" },
  ANKLE: { label: "Tobillo", inSentence: "el tobillo" },
  OTHER: { label: "Otra zona", inSentence: "otra zona" },
};

/** Orden de la cabeza a los pies, que es como se busca en una lista. */
export const PAIN_AREA_ORDER: readonly PainArea[] = [
  "NECK",
  "SHOULDER",
  "ELBOW",
  "WRIST",
  "UPPER_BACK",
  "LOWER_BACK",
  "HIP",
  "KNEE",
  "ANKLE",
  "OTHER",
];

/**
 * Series que de verdad había que hacer. Las que faltan de un ejercicio saltado
 * por molestias no son series pendientes: lo previsto pasa a ser lo hecho.
 */
export function effectivePlannedSets(exercise: {
  plannedSets: number;
  loggedSets: number;
  painSkipArea: PainArea | null;
}): number {
  return exercise.painSkipArea === null
    ? exercise.plannedSets
    : Math.min(exercise.plannedSets, exercise.loggedSets);
}

/** Un ejercicio saltado por molestias en una sesión terminada. */
export interface PainSkipRecord {
  sessionId: string;
  localDate: string;
  area: PainArea;
  exerciseName: string;
}

export interface PainAreaSummary {
  area: PainArea;
  /** Sesiones distintas con esa zona dentro de la ventana. */
  sessions: number;
  lastLocalDate: string;
  /** Ejercicios afectados, sin repetir, del más reciente al más antiguo. */
  exerciseNames: string[];
  /** Ya no es un día suelto: se ha repetido en varias sesiones. */
  repeated: boolean;
  reasonCode: "PAIN_SKIP_ONCE" | "PAIN_SKIP_REPEATED";
  message: string;
}

/** Agrupa por zona lo saltado en la ventana. Lo que más se repite va primero. */
export function summarizePainSkips(
  records: readonly PainSkipRecord[],
  todayLocalDate: string,
): PainAreaSummary[] {
  const since = addDays(todayLocalDate, -(PAIN_SKIP.WINDOW_DAYS - 1));
  const byArea = new Map<PainArea, PainSkipRecord[]>();
  for (const r of records) {
    if (r.localDate < since || r.localDate > todayLocalDate) continue;
    const list = byArea.get(r.area) ?? [];
    list.push(r);
    byArea.set(r.area, list);
  }

  return [...byArea.entries()]
    .map(([area, list]): PainAreaSummary => {
      const recent = [...list].sort((a, b) =>
        a.localDate < b.localDate ? 1 : a.localDate > b.localDate ? -1 : 0,
      );
      const sessions = new Set(recent.map((r) => r.sessionId)).size;
      const exerciseNames = [...new Set(recent.map((r) => r.exerciseName))];
      const repeated = sessions >= PAIN_SKIP.REPEATED_SESSIONS;
      const donde = PAIN_AREA_TEXT[area].inSentence;
      const cuales = joinNames(exerciseNames);
      return {
        area,
        sessions,
        lastLocalDate: recent[0].localDate,
        exerciseNames,
        repeated,
        reasonCode: repeated ? "PAIN_SKIP_REPEATED" : "PAIN_SKIP_ONCE",
        message: repeated
          ? `Molestias en ${donde} en ${sessions} sesiones de las últimas ${PAIN_SKIP.WINDOW_DAYS / 7} semanas (${cuales}). Ya no parece un día suelto: prueba a sustituir ${exerciseNames.length === 1 ? "ese ejercicio" : "esos ejercicios"} por una variante que no te moleste y, si sigue, que lo vea un profesional.`
          : `Saltaste ${cuales} por molestias en ${donde}. No cuenta como sesión acortada y, cuando vuelvas, no te subiré la carga.`,
      };
    })
    .sort(
      (a, b) =>
        b.sessions - a.sessions ||
        (a.lastLocalDate < b.lastLocalDate
          ? 1
          : a.lastLocalDate > b.lastLocalDate
            ? -1
            : 0),
    );
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}
