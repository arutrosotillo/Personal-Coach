import { Target } from "lucide-react";

import { HomeCard } from "@/components/home/home-card";
import { formatNumber, formatShortDate } from "@/lib/body-labels";
import { cycleName, formatKcal, rateText } from "@/lib/cycle-labels";
import type { HomeView } from "@/server/services/home.service";

/** En qué etapa estás y lo que eso significa hoy: calorías y macros. */
export function StageCard({ view }: { view: HomeView }) {
  const { active, target } = view.cycle;
  const { todayLocalDate } = view;

  return (
    <HomeCard
      icon={Target}
      tone="stage"
      title="Tu etapa"
      meta={active ? `Semana ${active.week}` : undefined}
      href={active ? "/progress#ciclo" : "/progress/cycle"}
    >
      <p className="text-2xl font-semibold tracking-tight">
        {active ? cycleName(active.strategy) : "Sin etapa activa"}
      </p>
      <p className="text-muted-foreground tnum mt-0.5 text-sm">
        {active
          ? `${rateText(active.strategy, active.weeklyRatePct)} · desde el ${formatShortDate(active.startDate, todayLocalDate)}`
          : "Elige una para que la app ajuste tus calorías."}
      </p>
      {active?.targetWeightKg != null ? (
        <p className="text-muted-foreground tnum text-sm">
          Peso objetivo: {formatNumber(active.targetWeightKg)} kg
        </p>
      ) : null}
      {target ? (
        <dl className="border-border mt-4 grid grid-cols-4 gap-2 border-t pt-3">
          <Macro label="kcal" value={formatKcal(target.kcal)} />
          <Macro label="proteína" value={`${target.proteinG} g`} />
          <Macro label="hidratos" value={`${target.carbsG} g`} />
          <Macro label="grasa" value={`${target.fatG} g`} />
        </dl>
      ) : null}
    </HomeCard>
  );
}

function Macro({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="tnum font-semibold">{value}</dd>
    </div>
  );
}
