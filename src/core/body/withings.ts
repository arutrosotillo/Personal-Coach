import { BODY_RANGES } from "@/core/schemas/body-measurement";
import { toLocalDate } from "@/core/dates";

/**
 * De los pesajes crudos de Withings a una lectura por día. Puro: ni red ni
 * reloj. El cliente HTTP vive en `server/withings/`.
 */

/** Tipos de medida que pedimos a `getmeas`. */
export const WITHINGS_MEASURE = { WEIGHT_KG: 1, FAT_RATIO_PCT: 6 } as const;

/**
 * `attrib` que NO se importan:
 *   1 · la báscula no sabe de quién es (puede ser de otra persona de casa);
 *   4 · lo que se teclea al crear la cuenta, que no es un pesaje.
 */
const IGNORED_ATTRIBS = new Set([1, 4]);

export interface WithingsMeasureGroup {
  /** Instante del pesaje, en segundos unix. */
  date: number;
  attrib: number;
  /** 1 = medida real; 2 = objetivo del usuario. */
  category: number;
  measures: ReadonlyArray<{ value: number; type: number; unit: number }>;
}

export interface ScaleDayReading {
  localDate: string;
  weightKg: number | null;
  bodyFatPct: number | null;
}

/**
 * Una lectura por día: la PRIMERA. Pesarse otra vez por la noche, vestido y
 * cenado, no puede cambiar el peso del día, que solo es comparable con el de
 * ayer si se toma en las mismas condiciones. El % graso puede salir de otro
 * pesaje si en el primero la báscula no llegó a medirlo.
 */
export function dailyScaleReadings(
  groups: readonly WithingsMeasureGroup[],
  timezone: string,
): ScaleDayReading[] {
  const byDay = new Map<string, ScaleDayReading>();
  const usable = groups
    .filter((g) => g.category === 1 && !IGNORED_ATTRIBS.has(g.attrib))
    .sort((a, b) => a.date - b.date);

  for (const group of usable) {
    const weightKg = read(group, WITHINGS_MEASURE.WEIGHT_KG, "weightKg");
    const bodyFatPct = read(
      group,
      WITHINGS_MEASURE.FAT_RATIO_PCT,
      "bodyFatPct",
    );
    if (weightKg === null && bodyFatPct === null) continue;
    const localDate = toLocalDate(new Date(group.date * 1000), timezone);
    const day = byDay.get(localDate) ?? {
      localDate,
      weightKg: null,
      bodyFatPct: null,
    };
    byDay.set(localDate, {
      localDate,
      weightKg: day.weightKg ?? weightKg,
      bodyFatPct: day.bodyFatPct ?? bodyFatPct,
    });
  }
  return [...byDay.values()].sort((a, b) =>
    a.localDate < b.localDate ? -1 : 1,
  );
}

/** Valor real = value × 10^unit, a un decimal, o `null` si falta o no es creíble. */
function read(
  group: WithingsMeasureGroup,
  type: number,
  range: keyof typeof BODY_RANGES,
): number | null {
  const m = group.measures.find((x) => x.type === type);
  if (!m) return null;
  const value = Math.round(m.value * 10 ** m.unit * 10) / 10;
  const { min, max } = BODY_RANGES[range];
  return value >= min && value <= max ? value : null;
}
