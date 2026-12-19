import { AppShell } from "@/components/layout/app-shell";
import { LinkList } from "@/components/layout/link-list";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { formatLocalDate } from "@/core/dates";
import { getCurrentProfile } from "@/server/auth/current-user";
import { listCompletedSessions } from "@/server/repositories/workout.repo";

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  const profile = await getCurrentProfile();
  const sessions = profile ? await listCompletedSessions(profile.id) : [];

  return (
    <AppShell>
      <PageHeader
        title="Historial"
        back={{ href: "/train", label: "Entrenar" }}
      />
      {sessions.length === 0 ? (
        <p className="text-muted-foreground">
          Aún no has completado ninguna sesión. Cuando termines un entrenamiento
          aparecerá aquí.
        </p>
      ) : (
        <LinkList
          items={sessions.map((s) => ({
            href: `/train/history/${s.id}`,
            label: s.templateName,
            detail: `${formatLocalDate(s.localDate)} · ${s.totalSets} series${
              s.durationMin != null ? ` · ${s.durationMin} min` : ""
            }`,
            // Sin esto, una descarga o un día con molestias se ven igual que un
            // día flojo: menos series que de costumbre y nada que lo explique.
            badge: (
              <>
                {s.deload ? <Badge variant="outline">Descarga</Badge> : null}
                {s.painSkipped > 0 ? (
                  <Badge variant="outline">Molestias</Badge>
                ) : null}
              </>
            ),
          }))}
        />
      )}
    </AppShell>
  );
}
