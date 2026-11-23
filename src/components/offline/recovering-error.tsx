"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  claimAutoReload,
  isTransientError,
  type ReloadLedger,
} from "@/lib/offline/transient-error";

/**
 * Lo que se ve cuando una pantalla no ha podido cargar, en vez de la pantalla
 * en inglés de Next ("This page couldn't load").
 *
 * Si el error es de TRANSPORTE —el caso típico: iOS suspendió la app con una
 * respuesta a medio llegar, ver `transient-error.ts`—, la pantalla se arregla
 * sola recargando. Pero NO recarga a ciegas: en una PWA instalada, recargar sin
 * red deja la página de error de Safari, que no tiene ni un botón para salir y
 * obliga a matar la app. Así que primero comprueba que el servidor responde;
 * si no, espera a que vuelva la red (al volver a la app, al recuperar
 * cobertura, o cada pocos segundos) y recarga entonces.
 *
 * Recargar es seguro también a mitad de un entrenamiento: las series, las notas
 * y la cola de envíos ya están escritas en el `localStorage` del móvil, y la
 * pantalla de la sesión las recupera al cargar.
 *
 * Los enlaces son `<a>` normales, no `<Link>`: lo que está roto es justo el
 * estado del router del cliente, y una navegación completa lo descarta entero.
 */

/** Cada cuánto se vuelve a mirar si hay red mientras se espera. */
const RETRY_EVERY_MS = 5_000;
/** Cuánto se espera la respuesta del servidor antes de darla por perdida. */
const PROBE_TIMEOUT_MS = 4_000;

type Phase = "recovering" | "waiting" | "failed";

export function RecoveringError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  const transient = isTransientError(error);
  const [phase, setPhase] = useState<Phase>(
    transient ? "recovering" : "failed",
  );

  useEffect(() => {
    // Queda en la consola de Safari (Mac → Desarrollo → iPhone): es la única
    // forma de ver qué pasó en el móvil.
    console.error(error);
  }, [error]);

  const busy = useRef(false);
  useEffect(() => {
    if (!transient) return;
    let finished = false;

    const attempt = async () => {
      if (finished || busy.current) return;
      busy.current = true;
      try {
        if (!(await serverReachable())) {
          if (!finished) setPhase("waiting");
          return;
        }
        if (finished) return;
        finished = true;
        if (claimAutoReload(sessionLedger(), Date.now())) {
          window.location.reload();
        } else {
          // Ya se recargó sola y no lo arregló: insistir sería un bucle.
          setPhase("failed");
        }
      } finally {
        busy.current = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void attempt();
    };

    void attempt();
    const timer = window.setInterval(() => void attempt(), RETRY_EVERY_MS);
    window.addEventListener("online", attempt);
    window.addEventListener("focus", attempt);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      finished = true;
      window.clearInterval(timer);
      window.removeEventListener("online", attempt);
      window.removeEventListener("focus", attempt);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [transient]);

  if (phase === "recovering") {
    return (
      <Screen>
        <p className="text-muted-foreground text-sm" role="status">
          Recuperando la conexión…
        </p>
      </Screen>
    );
  }

  return (
    <Screen>
      <p className="mb-1 text-lg font-medium">
        {phase === "waiting"
          ? "Sin conexión"
          : "No se ha podido cargar esta pantalla"}
      </p>
      <p className="text-muted-foreground mb-6 text-sm">
        {phase === "waiting"
          ? "Se recargará sola en cuanto vuelva la red. Lo que hayas registrado en el entrenamiento está guardado en el móvil."
          : "Vuelve a cargarla. Lo que hayas registrado en el entrenamiento está guardado en el móvil."}
      </p>
      <div className="mx-auto flex w-full max-w-xs flex-col gap-2">
        <Button
          type="button"
          className="min-h-11"
          onClick={() => window.location.reload()}
        >
          Recargar
        </Button>
        <Button
          variant="secondary"
          nativeButton={false}
          render={<a href="/train" />}
          className="min-h-11"
        >
          Ir a Entrenar
        </Button>
      </div>
      {error.digest ? (
        <p className="text-muted-foreground/70 mt-6 text-xs">
          Código del error: {error.digest}
        </p>
      ) : null}
    </Screen>
  );
}

function Screen({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-lg flex-1 px-4 pt-16 pb-24 text-center">
      {children}
    </main>
  );
}

/**
 * ¿Responde el servidor? Se pregunta por el manifiesto: es diminuto, no pasa
 * por el login (ver el `matcher` de `proxy.ts`) ni por el service worker, y
 * `no-store` evita que conteste la caché HTTP en vez de la red.
 */
async function serverReachable(): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch("/manifest.webmanifest", {
      cache: "no-store",
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

function sessionLedger(): ReloadLedger | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
