import { notFound, redirect } from "next/navigation";

import { AppShell } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/layout/page-header";
import { PainSkipControl } from "@/components/training/pain-skip-control";
import { formatLocalDate } from "@/core/dates";
import { getCurrentProfile } from "@/server/auth/current-user";
import { getCompletedSession } from "@/server/repositories/workout.repo";

export const dynamic = "force-dynamic";

/**
 * Una sesión terminada, serie a serie. Las series no se tocan aquí; lo único
 * que se puede corregir a posteriori es el MOTIVO de un ejercicio que quedó a
 * medias: si fue por molestias, la app deja de leerlo como sesión acortada.
 */
export default async function SessionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const profile = await getCurrentProfile();
  if (!profile) redirect("/onboarding");
  const session = await getCompletedSession(profile.id, id);
  if (!session) notFound();

  return (
    <AppShell>
      <PageHeader
        title={session.templateName}
        subtitle={
          <span className="tnum">
            {formatLocalDate(session.localDate)}
            {session.durationMin != null ? ` · ${session.durationMin} min` : ""}
            {session.deload ? " · descarga" : ""}
          </span>
        }
        back={{ href: "/train/history", label: "Historial" }}
      />
      <ul className="space-y-3">
        {session.exercises.map((e) => (
          <li key={e.id} className="bg-card rounded-2xl p-4">
            <p className="font-medium">{e.exerciseName}</p>
            <p className="text-muted-foreground tnum text-xs">
              {e.variantName} · {e.sets.length} de {e.plannedSets} series
            </p>
            {e.sets.length > 0 ? (
              <ul className="tnum mt-3 space-y-1 text-sm">
                {e.sets.map((s, i) => (
                  <li key={i} className="flex justify-between gap-4">
                    <span className="text-muted-foreground">Serie {i + 1}</span>
                    <span>
                      {s.weightKg.toLocaleString("es-ES")} kg × {s.reps}
                      <span className="text-muted-foreground">
                        {s.rir !== null ? ` · RIR ${s.rir}` : ""}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {e.painSkipArea !== null || e.sets.length < e.plannedSets ? (
              <div className="border-border mt-3 border-t pt-2">
                <PainSkipControl
                  workoutExerciseId={e.id}
                  exerciseName={e.exerciseName}
                  area={e.painSkipArea}
                />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {session.notes ? (
        <p className="text-muted-foreground mt-4 text-sm">{session.notes}</p>
      ) : null}
    </AppShell>
  );
}
