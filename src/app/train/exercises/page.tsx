import { redirect } from "next/navigation";

import { AppShell } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/layout/page-header";
import { ExerciseLibrary } from "@/components/training/exercise-library";
import { getCurrentProfile } from "@/server/auth/current-user";
import { listLibrary } from "@/server/repositories/exercise-library.repo";

export const dynamic = "force-dynamic";

export default async function ExerciseLibraryPage() {
  // La biblioteca ya no es global: incluye los ejercicios propios del perfil,
  // así que sin perfil no hay nada que enseñar.
  const profile = await getCurrentProfile();
  if (!profile) redirect("/onboarding");

  const exercises = await listLibrary(profile.id);
  return (
    <AppShell>
      <PageHeader
        title="Ejercicios"
        back={{ href: "/train", label: "Entrenar" }}
      />
      <ExerciseLibrary exercises={exercises} />
    </AppShell>
  );
}
