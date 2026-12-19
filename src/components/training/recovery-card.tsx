import { AlertTriangle, Activity, Utensils } from "lucide-react";
import Link from "next/link";

import type { FatigueAssessment } from "@/core/training/fatigue";
import type { PainAreaSummary } from "@/core/training/pain-skip";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Estado de recuperación y, si procede, recomendación de descarga (F3.3).
 *
 * Es ADVISORY: no hay ningún botón que aplique nada al programa. Muestra la
 * decisión, las señales que la disparan con sus números, y el plan sugerido.
 *
 * `nutritionHint` (R9 del ajuste calórico): si el rendimiento cae DESPUÉS de una
 * descarga estando en definición, la caída puede no ser fatiga sino energía.
 * Va antes del plan de descarga porque matiza justo eso, y remite a Progreso,
 * que es donde se decide.
 */

const LEVEL_LABEL: Record<FatigueAssessment["level"], string> = {
  LOW: "Recuperación correcta",
  MODERATE: "Fatiga moderada",
  HIGH: "Fatiga acumulada",
  INSUFFICIENT_DATA: "Sin datos suficientes",
};

const CONFIDENCE_LABEL = {
  LOW: "confianza baja",
  MEDIUM: "confianza media",
  HIGH: "confianza alta",
} as const;

export function RecoveryCard({
  fatigue,
  painAreas = [],
  nutritionHint = null,
}: {
  fatigue: FatigueAssessment;
  /** Zonas por las que se ha saltado algún ejercicio últimamente. */
  painAreas?: readonly PainAreaSummary[];
  nutritionHint?: string | null;
}) {
  const recommended = fatigue.decision === "DELOAD_RECOMMENDED";
  const painAction = fatigue.jointPain.level === "ACTION";

  return (
    <Card
      className={cn(
        "mb-6 border border-transparent",
        recommended && "border-amber-500/50",
        painAction && "border-destructive/50",
      )}
    >
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="text-muted-foreground size-4" aria-hidden />
            <h2 className="font-medium">
              {painAction
                ? "Cuida la articulación"
                : LEVEL_LABEL[fatigue.level]}
            </h2>
          </div>
          {recommended || fatigue.decision === "DELOAD_WATCH" ? (
            <Badge variant={recommended ? "default" : "outline"}>
              {recommended ? "Descarga recomendada" : "En vigilancia"}
            </Badge>
          ) : null}
        </div>

        {painAction ? (
          <p className="text-destructive flex gap-2 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{fatigue.jointPain.message}</span>
          </p>
        ) : null}

        {painAreas.map((p) => (
          <p key={p.area} className="text-sm">
            {p.message}
          </p>
        ))}

        <p className="text-muted-foreground text-sm">{fatigue.headline}</p>

        {nutritionHint ? (
          <div className="bg-muted/60 rounded-xl p-3">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Utensils className="size-4 shrink-0" aria-hidden />
              ¿Fatiga o falta de energía?
            </p>
            <p className="text-muted-foreground mt-1 text-xs">
              {nutritionHint}
            </p>
            <Link
              href="/progress#calorias"
              className="mt-2 inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4"
            >
              Ver Calorías en Progreso
            </Link>
          </div>
        ) : null}

        {fatigue.plan ? (
          <div className="bg-muted/60 rounded-xl p-3">
            <p className="text-sm font-medium">Descarga sugerida</p>
            <p className="text-muted-foreground mt-1 text-xs">
              {fatigue.plan.summary}
            </p>
            <p className="text-muted-foreground mt-2 text-xs">
              No cambio nada por mi cuenta: aplícala si la ves bien, o sigue con
              el plan y lo volvemos a mirar la semana que viene.
            </p>
          </div>
        ) : null}

        {/* El porqué, a un toque. Abierto de entrada solo si hay algo que
            decidir: un "todo en orden" no necesita justificarse a la vista. */}
        {fatigue.decision !== "INSUFFICIENT_DATA" ||
        fatigue.adaptation.message ||
        fatigue.signals.length > 0 ? (
          <details open={recommended} className="text-xs">
            <summary className="text-muted-foreground min-h-9 cursor-pointer py-2 underline underline-offset-4">
              En qué me baso
            </summary>
            <div className="text-muted-foreground space-y-2">
              {/* "Sin señales" y "sin datos comparables" son cosas distintas, y
                  tras un cambio de gimnasio hay que poder leer las dos. */}
              {fatigue.adaptation.message ? (
                <p>{fatigue.adaptation.message}</p>
              ) : null}
              {fatigue.signals.length > 0 ? (
                <ul className="space-y-1">
                  {fatigue.signals.map((s) => (
                    <li key={s.code} className="flex gap-2">
                      <span aria-hidden>·</span>
                      <span>{s.message}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {fatigue.decision !== "INSUFFICIENT_DATA" ? (
                <p>
                  {fatigue.numbers.sessionsInWindow}{" "}
                  {fatigue.numbers.sessionsInWindow === 1
                    ? "sesión"
                    : "sesiones"}{" "}
                  en {fatigue.numbers.windowDays} días ·{" "}
                  {CONFIDENCE_LABEL[fatigue.confidence]}
                </p>
              ) : null}
            </div>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}
