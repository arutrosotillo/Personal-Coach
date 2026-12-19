"use client";

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { syncWithingsAction } from "@/server/actions/withings.action";

/**
 * Trae los pesajes nuevos al abrir la app y al volver a ella.
 *
 * Un fallo automático no dice nada: no se pierde ningún pesaje (la próxima vez
 * trae lo pendiente) y un aviso rojo cada vez que falta cobertura solo enseña a
 * ignorar avisos. Pulsando el botón sí se contesta siempre.
 */
export function ScaleSync({ lastSyncLabel }: { lastSyncLabel: string }) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const sync = useCallback(async (manual: boolean) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const { status, importedDates } = await syncWithingsAction(manual);
      if (importedDates.length > 0) {
        toast.success(
          importedDates.length === 1
            ? "Pesaje nuevo de tu báscula."
            : `${importedDates.length} días nuevos de tu báscula.`,
        );
      } else if (manual) {
        if (status === "ok" || status === "recent") {
          toast("No hay pesajes nuevos.");
        } else if (status === "error") {
          toast.error("Withings no responde. Lo vuelvo a intentar luego.");
        }
      }
    } catch {
      if (manual) toast.error("Sin conexión: no he podido preguntar.");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    // El servidor decide si toca preguntar a Withings; aquí solo se avisa de
    // que la app está delante.
    const onVisible = () => {
      if (document.visibilityState === "visible") void sync(false);
    };
    const first = setTimeout(onVisible, 0);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sync]);

  return (
    <button
      type="button"
      onClick={() => void sync(true)}
      disabled={busy}
      aria-label="Actualizar pesajes de Withings"
      className="text-muted-foreground -mr-2 flex min-h-11 items-center gap-1.5 px-2 text-xs"
    >
      {lastSyncLabel}
      <RefreshCw
        className={cn("size-3.5", busy && "animate-spin")}
        aria-hidden
      />
    </button>
  );
}
