import Link from "next/link";

import { DailyCheckIn } from "@/components/home/daily-check-in";
import { Notices } from "@/components/home/notices";
import { ScaleSync } from "@/components/home/scale-sync";
import { StageCard } from "@/components/home/stage-card";
import { StrengthCard } from "@/components/home/strength-card";
import { WeightCard } from "@/components/home/weight-card";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { formatLocalDate } from "@/core/dates";
import { syncLabel } from "@/lib/home-labels";
import { getCurrentProfileOverview } from "@/server/auth/current-user";
import { getHomeView } from "@/server/services/home.service";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const overview = await getCurrentProfileOverview();

  if (!overview) {
    return (
      <AppShell>
        <div className="flex flex-col items-center gap-6 pt-16 text-center">
          <div>
            <h1 className="text-3xl font-semibold">Personal Coach</h1>
            <p className="text-muted-foreground mt-2">
              Entrenamiento, nutrición y seguimiento corporal.
            </p>
          </div>
          <Button
            nativeButton={false}
            render={<Link href="/onboarding" />}
            size="lg"
            className="min-h-12 w-full max-w-xs"
          >
            Empezar — crear mi plan
          </Button>
          <p className="text-muted-foreground text-xs">Unos 4 minutos.</p>
        </div>
      </AppShell>
    );
  }

  const now = new Date();
  const view = await getHomeView(overview.profile.id, now);
  const { todayLocalDate, yesterdayLocalDate, body, cycle, scale } = view;
  const today = body.history.find((m) => m.localDate === todayLocalDate);

  return (
    <AppShell>
      <header className="mb-5 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Hoy</h1>
          <p className="text-muted-foreground text-sm first-letter:uppercase">
            {formatLocalDate(todayLocalDate)}
          </p>
        </div>
        {scale.connected && !scale.needsReauth ? (
          <ScaleSync lastSyncLabel={syncLabel(scale.lastSyncAt, now)} />
        ) : scale.configured && !scale.connected ? (
          <Link
            href="/settings#withings"
            className="text-muted-foreground inline-flex min-h-11 items-center text-xs underline underline-offset-4"
          >
            Conectar Withings
          </Link>
        ) : null}
      </header>
      <div className="space-y-3">
        <Notices view={view} />
        <StageCard view={view} />
        <DailyCheckIn
          todayLocalDate={todayLocalDate}
          yesterdayLocalDate={yesterdayLocalDate}
          weightKg={today?.weightKg ?? null}
          scaleConnected={scale.connected && !scale.needsReauth}
          today={view.intakeToday}
          yesterday={view.intakeYesterday}
          targetKcal={cycle.target?.kcal ?? null}
          targetProteinG={cycle.target?.proteinG ?? null}
          waistDue={body.checkIn.status === "DUE"}
        />
        <WeightCard view={view} />
        <StrengthCard view={view} programId={overview.program?.id ?? null} />
      </div>
    </AppShell>
  );
}
