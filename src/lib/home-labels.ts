import type { BodyFatAnalysis, WeightTrendStatus } from "@/core/body";
import { diffDays } from "@/core/dates";
import type { PerformanceAssessment } from "@/core/insights";
import { formatShortDate, formatSigned } from "@/lib/body-labels";

/**
 * Los textos cortos de la pantalla de inicio. Mismas reglas que
 * `body-labels.ts`: si el motor no lo afirma, aquí no se insinúa.
 */

/** La tendencia en una o dos palabras, junto al número grande. */
export const WEIGHT_TREND_SHORT: Record<WeightTrendStatus, string> = {
  INSUFFICIENT_DATA: "Aún sin tendencia",
  INCONCLUSIVE: "Sin tendencia clara",
  MAINTAINING: "Estable",
  LOSING: "Bajando",
  GAINING: "Subiendo",
};

/** "Hoy", "Ayer" o la fecha corta. */
export function relativeDay(localDate: string, todayLocalDate: string): string {
  const days = diffDays(localDate, todayLocalDate);
  if (days === 0) return "Hoy";
  if (days === 1) return "Ayer";
  return formatShortDate(localDate, todayLocalDate);
}

/** Cuándo se miró la báscula por última vez. */
export function syncLabel(lastSyncAt: Date | null, now: Date): string {
  if (lastSyncAt === null) return "Withings conectada";
  const minutes = Math.floor((now.getTime() - lastSyncAt.getTime()) / 60_000);
  if (minutes < 2) return "Withings al día";
  if (minutes < 60) return `Withings hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Withings hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return `Withings hace ${days} ${days === 1 ? "día" : "días"}`;
}

/** Cómo va la fuerza, en una línea. */
export function strengthHeadline(performance: PerformanceAssessment): string {
  if (performance.reasonCode === "DELOAD_IN_WINDOW") {
    return "Estable, con una descarga reciente";
  }
  switch (performance.trend) {
    case "IMPROVING":
      return "Vas a más";
    case "STABLE":
      return "Te mantienes";
    case "DECLINING":
      return "Está bajando";
    case "INSUFFICIENT_DATA":
      return "Aún sin datos suficientes";
  }
}

export interface BodyFatLine {
  value: string;
  detail: string;
}

/**
 * El % graso como lo que es: un CAMBIO, nunca una cifra. Una báscula se
 * equivoca varios puntos en el valor, pero se equivoca casi igual cada día, así
 * que la diferencia sí dice algo cuando supera el error del método.
 *
 * `null` si no hay lecturas: sin báscula, la pantalla no reserva hueco.
 */
export function bodyFatLine(
  bodyFat: BodyFatAnalysis,
  todayLocalDate: string,
): BodyFatLine | null {
  if (bodyFat.status === "NOT_RECORDED") return null;
  const since =
    bodyFat.spanDays === null
      ? ""
      : ` en ${Math.max(1, Math.round(bodyFat.spanDays / 7))} semanas`;
  if (
    (bodyFat.status === "DECREASING" || bodyFat.status === "INCREASING") &&
    bodyFat.changePp !== null
  ) {
    return {
      value: bodyFat.status === "DECREASING" ? "Bajando" : "Subiendo",
      detail: `${formatSigned(bodyFat.changePp, 1)} puntos${since}`,
    };
  }
  if (bodyFat.status === "NOT_INTERPRETABLE") {
    return {
      value: "Sin cambio claro",
      detail: `Menos de ${bodyFat.minInterpretableChangePp} puntos${since}: es el error de la báscula`,
    };
  }
  return {
    value: "Midiendo",
    detail:
      bodyFat.trendAvailableFrom === null ||
      bodyFat.trendAvailableFrom <= todayLocalDate
        ? "Faltan lecturas para ver una tendencia"
        : `Tendencia a partir del ${formatShortDate(bodyFat.trendAvailableFrom, todayLocalDate)}`,
  };
}
