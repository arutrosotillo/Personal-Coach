"use client";

import { RecoveringError } from "@/components/offline/recovering-error";

import "./globals.css";

/**
 * El mismo límite que `error.tsx`, pero para cuando lo que falla es el propio
 * layout raíz (el corte de la respuesta puede caer en cualquier segmento).
 * Sustituye al layout entero, así que trae su `<html>`, el tema oscuro y los
 * estilos globales.
 */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  return (
    <html lang="es" className="dark h-full antialiased">
      <body className="flex min-h-full flex-col">
        <title>Personal Coach</title>
        <RecoveringError error={error} />
      </body>
    </html>
  );
}
