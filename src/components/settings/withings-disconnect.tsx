"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { disconnectWithingsAction } from "@/server/actions/withings.action";

export function WithingsDisconnect() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      className="text-muted-foreground min-h-11 w-full"
      disabled={pending}
      onClick={() => {
        if (
          !window.confirm(
            "¿Desconectar Withings? Los pesajes que ya han llegado se quedan.",
          )
        ) {
          return;
        }
        startTransition(async () => {
          const { ok } = await disconnectWithingsAction();
          if (ok) toast.success("Withings desconectada.");
          else toast.error("No se pudo desconectar. Prueba otra vez.");
        });
      }}
    >
      Desconectar
    </Button>
  );
}
