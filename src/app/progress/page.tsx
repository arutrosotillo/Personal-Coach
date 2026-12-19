import Link from "next/link";

import { CalorieAdjustmentCard } from "@/components/body/calorie-adjustment-card";
import { CompositionCard, CycleCard } from "@/components/cycles/cycle-card";
import { assessPerformance } from "@/core/insights";
import { CheckInCard } from "@/components/body/check-in-card";
import { InsightCard } from "@/components/body/insight-card";
import { TargetWeightActions } from "@/components/body/target-weight-actions";
import { MeasurementHistory } from "@/components/body/measurement-history";
import { WeightChart } from "@/components/body/weight-chart";
import { AppShell } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatConfidenceInterval,
  formatNumber,
  formatShortDate,
  formatSigned,
  formatWindow,
  showsSlope,
  targetWeightStatus,
  WAIST_STATUS_TITLE,
  WEIGHT_REASON_HINT,
  WEIGHT_STATUS_TITLE,
} from "@/lib/body-labels";
import { bodyFatLine, compositionHeadline } from "@/lib/home-labels";
import { getCurrentProfile } from "@/server/auth/current-user";
import {
  getBodyProgress,
  getGoalForEdit,
  MIN_WEIGHINGS_FOR_REFERENCE,
} from "@/server/services/body.service";
import { getCycleOverview } from "@/server/services/cycle.service";
import { getTrainingAnalysis } from "@/server/services/fatigue.service";
import { getCalorieAdjustment } from "@/server/services/nutrition-adjustment.service";

export const dynamic = "force-dynamic";

/**
 * Progreso corporal: el detalle al que se llega tocando la portada.
 *
 * La pantalla no interpreta: enseña exactamente lo que dice el motor y con sus
 * mismas cautelas. Tres reglas que explican por qué no hay flechas de colores:
 *
 *   · Con `INCONCLUSIVE` no se insinúa dirección. No se enseña la pendiente ni
 *     una flecha "por si acaso": se dice que todavía no hay tendencia clara.
 *   · Que el peso suba o baje no es bueno ni malo. Depende del objetivo, y
 *     valorarlo es trabajo de B5, no de esta pantalla. Por eso no hay verde ni
 *     rojo en ningún sitio.
 *   · La "confianza" del motor es PRECISIÓN, no aprobación. Se enseña como lo
 *     que es —el margen de error en kg/semana— y no como una nota.
 */
export default async function ProgressPage() {
  const profile = await getCurrentProfile();

  if (!profile) {
    return (
      <AppShell>
        <h1 className="mb-4 text-2xl font-semibold">Progreso</h1>
        <Card>
          <CardContent className="space-y-3">
            <p className="text-muted-foreground text-sm">
              Todavía no tienes perfil. Completa el onboarding y empezaremos a
              seguir tu progreso desde el primer dato.
            </p>
            <Button
              nativeButton={false}
              render={<Link href="/onboarding" />}
              className="min-h-11 w-full"
            >
              Crear mi plan
            </Button>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  // El análisis de entrenamiento se lee UNA vez y lo comparten el cruce
  // cuerpo × rendimiento, la recomposición y el aviso de composición.
  const now = new Date();
  const training = await getTrainingAnalysis(profile.id, now).catch(() => null);
  const performance = training ? assessPerformance(training) : null;
  const performanceTrend = performance?.trend ?? null;
  const [
    {
      analysis,
      history,
      chartSeries,
      fatSeries,
      checkIn,
      phaseStartLocalDate,
      insight,
    },
    editableGoal,
    calorieAdjustment,
  ] = await Promise.all([
    getBodyProgress(profile.id, now, training),
    getGoalForEdit(profile.id),
    getCalorieAdjustment(profile.id, now, performance),
  ]);
  const cycle = await getCycleOverview(profile.id, now, {
    adjustment: calorieAdjustment,
    performanceTrend,
  });
  const { weight, waist, bodyFat, goal, todayLocalDate } = analysis;
  // El peso con el que la app compara el objetivo: la media suavizada de la
  // fase. Con menos de 3 pesajes no hay media que enseñar.
  const referenceKg =
    weight.series.length >= MIN_WEIGHINGS_FOR_REFERENCE
      ? weight.latestEmaKg
      : null;
  const targetStatus =
    goal && goal.kgToTargetWeight !== null
      ? targetWeightStatus(goal.expectedDirection, goal.kgToTargetWeight)
      : null;
  const hoy = history.find((m) => m.localDate === todayLocalDate);

  // Historial RECIENTE: con pesaje diario, medio año son 180 filas y la
  // pantalla deja de servir para nada. La serie completa sigue en la curva y
  // en la tabla accesible del gráfico.
  // La nota de fase solo aparece cuando el recorte RECORTA de verdad: si hay
  // mediciones anteriores al inicio de la fase que el análisis está dejando
  // fuera. Para quien nunca ha cambiado de objetivo, la fase empezó en el
  // onboarding y no hay nada antes, así que la nota sería ruido.
  const phaseClipsHistory =
    phaseStartLocalDate !== null &&
    history.some((m) => m.localDate < phaseStartLocalDate);

  const fatLine = bodyFatLine(bodyFat, todayLocalDate);
  const composition = bodyFat.composition;
  const compositionTitle = compositionHeadline(composition);

  const RECIENTES = 20;
  const recientes = history.slice(0, RECIENTES);

  return (
    <AppShell>
      <PageHeader title="Progreso" back={{ href: "/", label: "Hoy" }} />

      <div className="space-y-3">
        {/* ── Peso: número, tendencia y curva en la misma tarjeta. La curva es
             el historial COMPLETO aunque la tendencia se acote a la fase actual:
             acotar lo que se afirma no es borrar lo que se ve. ── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Peso</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {weight.latestKg === null ? (
              <p className="text-muted-foreground text-sm">
                Aún no has registrado ningún peso.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-muted-foreground text-xs">
                    Último pesaje ·{" "}
                    {formatShortDate(weight.latestLocalDate!, todayLocalDate)}
                  </p>
                  <p className="tnum text-4xl font-semibold tracking-tight">
                    {formatNumber(weight.latestKg)}
                    <span className="text-muted-foreground ml-1 text-base font-normal">
                      kg
                    </span>
                  </p>
                </div>
                {referenceKg !== null ? (
                  <div>
                    <p className="text-muted-foreground text-xs">
                      Peso de referencia
                    </p>
                    <p className="tnum text-4xl font-semibold tracking-tight">
                      {formatNumber(referenceKg)}
                      <span className="text-muted-foreground ml-1 text-base font-normal">
                        kg
                      </span>
                    </p>
                  </div>
                ) : null}
              </div>
            )}

            <div>
              <p className="font-medium">
                {WEIGHT_STATUS_TITLE[weight.status]}
              </p>
              {showsSlope(weight.status) && weight.trend ? (
                <p className="text-muted-foreground tnum mt-0.5 text-sm">
                  <span className="text-foreground font-medium">
                    {formatSigned(weight.trend.slopePerWeek)} kg/semana
                  </span>{" "}
                  ·{" "}
                  {formatConfidenceInterval(
                    weight.trend.ciLowPerWeek,
                    weight.trend.ciHighPerWeek,
                    "kg/semana",
                  )}
                </p>
              ) : weight.trend ? (
                // Sin dirección afirmable se enseña el margen, nunca la
                // pendiente: es lo único que se puede sostener.
                <p className="text-muted-foreground tnum mt-0.5 text-sm">
                  Margen actual:{" "}
                  {formatConfidenceInterval(
                    weight.trend.ciLowPerWeek,
                    weight.trend.ciHighPerWeek,
                    "kg/semana",
                  )}
                </p>
              ) : null}
              {WEIGHT_REASON_HINT[weight.reasonCode] ? (
                <p className="text-muted-foreground mt-0.5 text-sm">
                  {WEIGHT_REASON_HINT[weight.reasonCode]}
                </p>
              ) : null}
            </div>

            {chartSeries.length >= 2 ? (
              <WeightChart
                series={chartSeries}
                fatSeries={fatSeries}
                todayLocalDate={todayLocalDate}
              />
            ) : null}

            <div className="text-muted-foreground tnum space-y-1 text-xs">
              {referenceKg !== null ? (
                <p>
                  El peso de referencia es la media suavizada de tus pesajes: es
                  el que usa la app para tu objetivo.
                </p>
              ) : null}
              {weight.windowDays !== null ? (
                <p>
                  Calculado sobre los {formatWindow(weight.windowDays)} ·{" "}
                  {weight.measurementsInWindow} pesajes
                  {weight.series.length > 1 && weight.totalChangeKg !== null
                    ? ` · ${formatSigned(weight.totalChangeKg, 1)} kg desde el primero`
                    : ""}
                </p>
              ) : null}
              {/* Si la fase empezó hace poco, decirlo evita que "faltan
                  mediciones" parezca un fallo cuando es la consecuencia
                  correcta de haber cambiado de objetivo. */}
              {phaseClipsHistory ? (
                <p>
                  Tu etapa actual empezó el{" "}
                  {formatShortDate(phaseStartLocalDate!, todayLocalDate)}: la
                  tendencia solo usa lo registrado desde entonces.
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>

        {/* ── Composición: qué parte del cambio de peso es grasa. La curva del
             % está arriba, con la del peso; aquí va lo que significa. ── */}
        {fatLine ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Grasa corporal</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <p className="text-xl font-semibold tracking-tight">
                  {compositionTitle ?? fatLine.value}
                </p>
                <p className="text-muted-foreground tnum text-sm">
                  {compositionTitle
                    ? `% de grasa: ${formatSigned(bodyFat.changePp ?? 0, 1)} puntos en ${Math.round((bodyFat.spanDays ?? 0) / 7)} semanas`
                    : fatLine.detail}
                </p>
              </div>
              {compositionTitle && composition ? (
                <dl className="grid grid-cols-3 gap-3">
                  {[
                    ["Peso", composition.weightChangeKg],
                    ["Grasa", composition.fatChangeKg],
                    ["Masa magra", composition.leanChangeKg],
                  ].map(([label, change]) => (
                    <div key={label}>
                      <dt className="text-muted-foreground text-xs">{label}</dt>
                      <dd className="tnum text-lg font-medium">
                        {formatSigned(Number(change), 1)} kg
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              <p className="text-muted-foreground tnum text-xs">
                {bodyFat.status === "MIXED_RELIABILITY"
                  ? "Tus lecturas vienen de métodos distintos, así que no son comparables entre sí. "
                  : ""}
                {compositionTitle && composition
                  ? `Son cifras aproximadas: un cambio de menos de ${formatNumber(composition.minInterpretableChangeKg)} kg en la grasa o en la masa magra puede ser error de la báscula. La masa magra incluye músculo, pero también agua; si además sube tu fuerza, es más probable que sea músculo.`
                  : `Última lectura: ${formatNumber(bodyFat.latestPct ?? 0)} %. La cifra puede fallar varios puntos; lo que sirve es hacia dónde se mueve.`}
              </p>
            </CardContent>
          </Card>
        ) : null}

        {/* ── Insight cuerpo × rendimiento. Se pinta solo, y solo cuando
             el motor tiene algo defendible que decir. ── */}
        <InsightCard insight={insight} />

        {/* ── En qué etapa estás, tus calorías y tu mantenimiento ── */}
        <div id="ciclo" className="scroll-mt-4 space-y-3">
          <CycleCard overview={cycle} />
          <CompositionCard advisory={cycle.composition} />
        </div>

        {/* ── Objetivo ── */}
        {goal ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Tu objetivo</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                <div>
                  <dt className="text-muted-foreground text-xs">
                    Ritmo objetivo
                  </dt>
                  <dd className="tnum font-medium">
                    {/* Un objetivo de ritmo cero se dice con palabras: leer
                        "±0,00 kg/semana" no ayuda a nadie. */}
                    {goal.expectedDirection === "FLAT"
                      ? "Mantener el peso"
                      : goal.targetKgPerWeek === null
                        ? "—"
                        : `${formatSigned(goal.targetKgPerWeek)} kg/semana`}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">Ritmo real</dt>
                  <dd className="tnum font-medium">
                    {goal.observedKgPerWeek === null ? (
                      <span className="text-muted-foreground font-normal">
                        Sin tendencia todavía
                      </span>
                    ) : (
                      `${formatSigned(goal.observedKgPerWeek)} kg/semana`
                    )}
                  </dd>
                </div>
                {goal.targetWeightKg !== null ? (
                  <>
                    <div>
                      <dt className="text-muted-foreground text-xs">
                        Peso objetivo
                      </dt>
                      <dd className="tnum font-medium">
                        {formatNumber(goal.targetWeightKg)} kg
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground text-xs">
                        {targetStatus?.label ?? "Te quedan"}
                      </dt>
                      <dd className="tnum font-medium">
                        {targetStatus?.value ?? "—"}
                      </dd>
                    </div>
                  </>
                ) : null}
              </dl>
              <TargetWeightActions
                goal={editableGoal}
                reached={targetStatus?.reached ?? false}
                referenceKg={referenceKg}
              />
            </CardContent>
          </Card>
        ) : null}

        {/* ── Ajuste calórico: solo propone, nunca aplica solo ── */}
        <div id="calorias" className="scroll-mt-4">
          <CalorieAdjustmentCard
            adjustment={calorieAdjustment}
            todayLocalDate={todayLocalDate}
          />
        </div>

        {/* ── Cintura: solo si hay algo que enseñar ── */}
        {waist.latestCm !== null ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Cintura</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1">
              <p className="tnum text-2xl font-semibold">
                {formatNumber(waist.latestCm)}
                <span className="text-muted-foreground ml-1 text-base font-normal">
                  cm
                </span>
              </p>
              <p className="text-sm">{WAIST_STATUS_TITLE[waist.status]}</p>
              {waist.fittedChangeCm !== null ? (
                <p className="text-muted-foreground tnum text-xs">
                  {formatSigned(waist.fittedChangeCm, 1)} cm ajustados · una
                  cinta métrica en casa no distingue cambios menores de{" "}
                  {formatNumber(waist.minDetectableChangeCm)} cm
                </p>
              ) : null}
            </CardContent>
          </Card>
        ) : null}

        {/* ── Check-in: discreto, y nunca bloquea nada ── */}
        <div id="medidas" className="scroll-mt-4">
          <CheckInCard
            checkIn={checkIn}
            todayLocalDate={todayLocalDate}
            todayWeightKg={hoy?.weightKg ?? null}
            goal={editableGoal}
          />
        </div>

        {/* ── Historial ── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Historial</CardTitle>
          </CardHeader>
          <CardContent>
            <MeasurementHistory
              rows={recientes}
              todayLocalDate={todayLocalDate}
              takenDates={history.map((m) => m.localDate)}
            />
            {history.length > RECIENTES ? (
              <p className="text-muted-foreground tnum mt-3 text-xs">
                Mostrando las {RECIENTES} más recientes de {history.length}.
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
