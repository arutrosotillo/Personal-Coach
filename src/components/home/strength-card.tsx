import { Dumbbell } from "lucide-react";

import { HomeCard } from "@/components/home/home-card";
import { strengthHeadline } from "@/lib/home-labels";
import { PAIN_AREA_TEXT } from "@/core/training/pain-skip";
import type { HomeView } from "@/server/services/home.service";

/**
 * Cómo va la fuerza: cuántos ejercicios suben, se mantienen o bajan, según el
 * motor de progresión. El detalle por ejercicio, en las estadísticas del bloque.
 */
export function StrengthCard({
  view,
  programId,
}: {
  view: HomeView;
  programId: string | null;
}) {
  const { performance, week, training } = view;
  if (!week) return null;
  const done = week.templates.filter((t) => t.done).length;
  const next = week.templates.find((t) => !t.done) ?? null;
  const pain = training?.context.painAreas ?? [];
  const parts = performance
    ? [
        { label: "suben", n: performance.improving, bar: "bg-tone-strength" },
        {
          label: "se mantienen",
          n: performance.stable,
          bar: "bg-muted-foreground/60",
        },
        { label: "bajan", n: performance.declining, bar: "bg-viz-down" },
      ]
    : [];
  const judged = performance?.judged ?? 0;

  return (
    <HomeCard
      icon={Dumbbell}
      tone="strength"
      title="Fuerza"
      meta={`${done} de ${week.templates.length} esta semana`}
      href={programId ? `/program/stats/${programId}` : "/train"}
    >
      <p className="text-2xl font-semibold tracking-tight">
        {performance
          ? strengthHeadline(performance)
          : "Aún sin datos suficientes"}
      </p>
      {judged > 0 ? (
        <>
          <div className="mt-3 flex h-2 gap-0.5" aria-hidden>
            {parts
              .filter((p) => p.n > 0)
              .map((p) => (
                <span
                  key={p.label}
                  className={`rounded-full ${p.bar}`}
                  style={{ flexGrow: p.n, flexBasis: 0 }}
                />
              ))}
          </div>
          <ul className="text-muted-foreground tnum mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {parts
              .filter((p) => p.n > 0)
              .map((p) => (
                <li key={p.label} className="flex items-center gap-1.5">
                  <span
                    className={`size-2 rounded-full ${p.bar}`}
                    aria-hidden
                  />
                  <span className="text-foreground font-medium">{p.n}</span>
                  {p.n === 1
                    ? ({ suben: "sube", "se mantienen": "se mantiene" }[
                        p.label
                      ] ?? "baja")
                    : p.label}
                </li>
              ))}
          </ul>
        </>
      ) : (
        <p className="text-muted-foreground mt-0.5 text-sm">
          Con tres sesiones de cada ejercicio ya se puede comparar.
        </p>
      )}
      {pain.length > 0 ? (
        <p className="border-border text-muted-foreground mt-4 border-t pt-3 text-sm">
          Saltado por molestias:{" "}
          <span className="text-foreground">
            {pain
              .map(
                (p) =>
                  `${PAIN_AREA_TEXT[p.area].label}${p.sessions > 1 ? ` (${p.sessions} sesiones)` : ""}`,
              )
              .join(", ")}
          </span>
        </p>
      ) : null}
      {next ? (
        <p className="text-muted-foreground mt-3 text-sm">
          Siguiente: <span className="text-foreground">{next.name}</span>
        </p>
      ) : null}
    </HomeCard>
  );
}
