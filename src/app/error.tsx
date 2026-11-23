"use client";

import { RecoveringError } from "@/components/offline/recovering-error";

/**
 * Límite de error de todas las pantallas (todo lo que cuelga del layout raíz).
 *
 * Sin él, cualquier excepción del cliente acababa en la pantalla por defecto de
 * Next, en inglés y sin recuperarse: "This page couldn't load". La causa real
 * más frecuente era una respuesta cortada al suspender la PWA, que se arregla
 * recargando; `RecoveringError` lo hace sola cuando hay red.
 */
export default function RouteError({
  error,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  return <RecoveringError error={error} />;
}
