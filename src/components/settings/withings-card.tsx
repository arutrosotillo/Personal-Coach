import { WithingsDisconnect } from "@/components/settings/withings-disconnect";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { syncLabel } from "@/lib/home-labels";
import { cn } from "@/lib/utils";
import type { WithingsConnectionView } from "@/server/services/withings.service";

/** Lo que cuenta la vuelta de Withings (`/settings?withings=…`). */
const RESULT: Record<string, string> = {
  connected:
    "Conectada. Tu próximo pesaje aparecerá solo en la pantalla de inicio.",
  cancelled: "No se ha conectado: cancelaste el permiso en Withings.",
  error: "Withings no ha completado la conexión. Vuelve a intentarlo.",
  config: "Faltan las claves de Withings en el servidor.",
};

export function WithingsCard({
  connection,
  result,
  callbackUrl,
  now,
}: {
  connection: WithingsConnectionView;
  /** Resultado de volver de Withings, si venimos de allí. */
  result: string | null;
  callbackUrl: string;
  now: Date;
}) {
  const { configured, connected, needsReauth, lastSyncAt } = connection;
  const message = result ? RESULT[result] : undefined;

  return (
    <Card id="withings" className="scroll-mt-4">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span>Báscula Withings</span>
          {connected ? (
            <span className="text-muted-foreground text-xs font-normal">
              {needsReauth ? "Permiso caducado" : syncLabel(lastSyncAt, now)}
            </span>
          ) : null}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {message ? (
          <p role="status" className="bg-muted rounded-xl px-3 py-2">
            {message}
          </p>
        ) : null}
        <p className="text-muted-foreground">
          {!configured
            ? "Para que el peso llegue solo hace falta registrar la app una vez en Withings y poner sus dos claves en el servidor."
            : needsReauth
              ? "Tus pesajes han dejado de llegar. Vuelve a dar permiso y seguirá donde estaba."
              : connected
                ? "El peso y la tendencia de grasa llegan al abrir la app. Lo que escribas a mano siempre manda sobre la báscula."
                : "Te pesas y el peso aparece en la app, sin escribirlo. También trae la grasa, que se usa solo como tendencia."}
        </p>
        {!configured ? (
          <ol className="text-muted-foreground list-decimal space-y-2 pl-5">
            <li>
              Crea una aplicación en{" "}
              <a
                href="https://developer.withings.com/dashboard/"
                target="_blank"
                rel="noreferrer noopener"
                className="text-foreground underline underline-offset-4"
              >
                developer.withings.com
              </a>
              .
            </li>
            <li>
              Como dirección de vuelta (Callback URL) pon{" "}
              <code className="text-foreground break-all">{callbackUrl}</code>
            </li>
            <li>
              Guarda sus claves en el servidor como{" "}
              <code className="break-all">WITHINGS_CLIENT_ID</code> y{" "}
              <code className="break-all">WITHINGS_CLIENT_SECRET</code>.
            </li>
          </ol>
        ) : !connected || needsReauth ? (
          // <a> y no <Link>: la ruta redirige a Withings y no debe precargarse.
          <a
            href="/api/withings/connect"
            className={cn(buttonVariants(), "min-h-12 w-full")}
          >
            {needsReauth ? "Volver a conectar" : "Conectar Withings"}
          </a>
        ) : null}
        {connected ? <WithingsDisconnect /> : null}
      </CardContent>
    </Card>
  );
}
