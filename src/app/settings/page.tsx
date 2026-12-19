import { headers } from "next/headers";
import Link from "next/link";

import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { LinkList } from "@/components/layout/link-list";
import { LogoutButton } from "@/components/layout/logout-button";
import { WithingsCard } from "@/components/settings/withings-card";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { workActivityLabel } from "@/lib/labels";
import { getCurrentProfileOverview } from "@/server/auth/current-user";
import { getWithingsConnection } from "@/server/services/withings.service";
import { withingsRedirectUri } from "@/server/withings/client";

export const dynamic = "force-dynamic";

/** La dirección pública de la app, tal como la ve el navegador. */
async function appOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto =
    h.get("x-forwarded-proto") ??
    (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ withings?: string | string[] }>;
}) {
  const [overview, params, origin] = await Promise.all([
    getCurrentProfileOverview(),
    searchParams,
    appOrigin(),
  ]);
  const withings = overview
    ? await getWithingsConnection(overview.profile.id)
    : null;

  return (
    <AppShell>
      <h1 className="mb-5 text-3xl font-semibold tracking-tight">Ajustes</h1>

      {overview ? (
        <div className="space-y-3">
          {withings ? (
            <WithingsCard
              connection={withings}
              result={
                typeof params.withings === "string" ? params.withings : null
              }
              callbackUrl={withingsRedirectUri(origin)}
              now={new Date()}
            />
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Perfil</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <p>
                <span className="text-muted-foreground">Nacimiento:</span>{" "}
                <span className="tnum">{overview.profile.birthDate}</span>
              </p>
              <p>
                <span className="text-muted-foreground">Altura:</span>{" "}
                <span className="tnum">{overview.profile.heightCm} cm</span>
              </p>
              <p>
                <span className="text-muted-foreground">Pasos/día:</span>{" "}
                <span className="tnum">
                  {overview.profile.dailySteps?.toLocaleString("es-ES") ?? "—"}
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">
                  Actividad laboral:
                </span>{" "}
                {workActivityLabel(overview.profile.workActivity)}
              </p>
              <Button
                nativeButton={false}
                render={<Link href="/onboarding" />}
                variant="secondary"
                className="mt-3 min-h-11 w-full"
              >
                Repetir onboarding (actualiza tu plan)
              </Button>
              <p className="text-muted-foreground pt-1 text-xs">
                Repetirlo no borra tu historial: actualiza el perfil, cierra el
                objetivo anterior y genera un programa nuevo. Para cambiar solo
                de objetivo no hace falta: en Progreso, «Finalizar ciclo» te
                deja empezar otro sin tocar tu programa.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Tus datos</CardTitle>
            </CardHeader>
            <CardContent className="text-muted-foreground space-y-2 text-sm">
              <p>
                Todo se guarda en tu propia base de datos PostgreSQL, a la que
                solo accedes tú. Sin analítica y sin rastreadores.
              </p>
              <p>
                {withings?.connected
                  ? "La app lee de Withings tu peso y tu % de grasa. No le envía nada de lo que guardas aquí."
                  : "Tus datos no salen hacia ningún tercero. Si conectas Withings, la app solo lee de allí: no le envía nada."}
              </p>
              <p>
                Copia de seguridad manual: <code>pnpm db:backup</code> guarda un
                volcado completo en <code>exports/</code>.
              </p>
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="pt-8 text-center">
          <p className="text-muted-foreground">Aún no hay perfil.</p>
          <Button
            nativeButton={false}
            render={<Link href="/onboarding" />}
            className="mt-4 min-h-11"
          >
            Crear mi plan
          </Button>
        </div>
      )}

      <div className="mt-3">
        <LinkList
          items={[
            {
              href: "/science",
              label: "Ciencia",
              detail: "Por qué la app te dice lo que te dice, con sus fuentes",
            },
          ]}
        />
      </div>

      <Card className="mt-3">
        <CardHeader>
          <CardTitle className="text-base">Sesión</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-muted-foreground text-sm">
            Estás dentro en este dispositivo. La sesión se renueva sola mientras
            uses la app y caduca a los 90 días sin usarla.
          </p>
          <LogoutButton />
        </CardContent>
      </Card>
    </AppShell>
  );
}
