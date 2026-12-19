import { Scale } from "lucide-react";

import { HomeCard } from "@/components/home/home-card";
import { TrendSparkline } from "@/components/home/trend-sparkline";
import { addDays } from "@/core/dates";
import {
  formatNumber,
  formatShortDate,
  formatSigned,
  showsSlope,
  WEIGHT_REASON_HINT,
} from "@/lib/body-labels";
import {
  bodyFatLine,
  relativeDay,
  WEIGHT_TREND_SHORT,
} from "@/lib/home-labels";
import type { HomeView } from "@/server/services/home.service";

/** Cuántos días enseña la curva pequeña. */
const CHART_DAYS = 30;

/** El peso, su tendencia y —si hay báscula— hacia dónde va la grasa. */
export function WeightCard({ view }: { view: HomeView }) {
  const { todayLocalDate, body, scale } = view;
  const { weight, bodyFat } = body.analysis;
  // El último pesaje de TODO el historial: al empezar una etapa el análisis
  // arranca de cero, pero tu peso de ayer sigue siendo tu peso.
  const last = body.history.find((m) => m.weightKg !== null);
  const fat = bodyFatLine(bodyFat, todayLocalDate);

  if (!last || last.weightKg === null) {
    return (
      <HomeCard
        icon={Scale}
        tone="weight"
        title="Tendencia de peso"
        href="/progress"
      >
        <p className="text-lg font-medium">Aún no hay pesajes</p>
        <p className="text-muted-foreground mt-0.5 text-sm">
          {scale.connected
            ? "Súbete a tu báscula Withings y el primero aparecerá aquí solo."
            : "Anota el primero en el check-in de arriba."}
        </p>
      </HomeCard>
    );
  }

  const since = addDays(todayLocalDate, -(CHART_DAYS - 1));
  const points = body.chartSeries
    .filter((p) => p.localDate >= since)
    .map((p) => ({
      localDate: p.localDate,
      raw: p.rawKg as number,
      trend: p.emaKg as number,
    }));
  const slope =
    showsSlope(weight.status) && weight.trend
      ? weight.trend.slopePerWeek
      : null;
  // Recién cambiada de etapa, la curva está llena y la tendencia vacía: sin
  // decir por qué parece un error.
  const newStage =
    weight.status === "INSUFFICIENT_DATA" &&
    body.phaseStartLocalDate !== null &&
    body.history.some((m) => m.localDate < body.phaseStartLocalDate!);
  const hint =
    slope !== null
      ? null
      : newStage
        ? `La tendencia empieza de cero con tu etapa (${formatShortDate(body.phaseStartLocalDate!, todayLocalDate)}). En unas dos semanas la tendrás.`
        : WEIGHT_REASON_HINT[weight.reasonCode];

  return (
    <HomeCard
      icon={Scale}
      tone="weight"
      title="Tendencia de peso"
      meta={relativeDay(last.localDate, todayLocalDate)}
      href="/progress"
    >
      <div className="flex items-end justify-between gap-4">
        <p className="tnum text-4xl font-semibold tracking-tight">
          {formatNumber(last.weightKg)}
          <span className="text-muted-foreground ml-1 text-base font-normal tracking-normal">
            kg
          </span>
        </p>
        <p className="pb-1 text-right text-sm">
          <span className="font-medium">
            {WEIGHT_TREND_SHORT[weight.status]}
          </span>
          {slope !== null ? (
            <span className="text-muted-foreground tnum block text-xs">
              {formatSigned(slope)} kg/semana
            </span>
          ) : null}
        </p>
      </div>
      {points.length >= 2 ? (
        <div className="mt-3">
          <TrendSparkline
            points={points}
            color="var(--tone-weight)"
            minSpan={2}
            label={`Tendencia de tu peso en los últimos ${CHART_DAYS} días, ${points.length} pesajes.`}
          />
        </div>
      ) : null}
      {hint ? (
        <p className="text-muted-foreground mt-2 text-xs">{hint}</p>
      ) : null}
      {fat ? (
        <div className="border-border mt-4 flex items-baseline justify-between gap-4 border-t pt-3">
          <p className="text-muted-foreground shrink-0 text-sm">Grasa</p>
          <p className="text-right text-sm">
            <span className="font-medium">{fat.value}</span>
            <span className="text-muted-foreground tnum block text-xs">
              {fat.detail}
            </span>
          </p>
        </div>
      ) : null}
    </HomeCard>
  );
}
