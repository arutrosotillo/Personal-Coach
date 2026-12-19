"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import type { PainArea } from "@/core/enums";
import { PAIN_AREA_TEXT } from "@/core/training/pain-skip";
import { PainAreaSheet } from "@/components/training/pain-area-sheet";
import { setPainSkipAction } from "@/server/actions/workout.action";

/** Marcar o quitar "por molestias" en un ejercicio de una sesión ya terminada. */
export function PainSkipControl({
  workoutExerciseId,
  exerciseName,
  area,
}: {
  workoutExerciseId: string;
  exerciseName: string;
  area: PainArea | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function save(next: PainArea | null) {
    setOpen(false);
    startTransition(async () => {
      const res = await setPainSkipAction({ workoutExerciseId, area: next });
      if (!res.ok) {
        toast.error(res.error ?? "No se pudo guardar.");
        return;
      }
      toast.success(
        next === null
          ? "Marca quitada"
          : `Anotado: molestias en ${PAIN_AREA_TEXT[next].inSentence}`,
      );
      router.refresh();
    });
  }

  return (
    <>
      {area === null ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => setOpen(true)}
          aria-label={`Marcar ${exerciseName} como saltado por molestias`}
          className="text-muted-foreground min-h-11 text-sm underline underline-offset-4 disabled:opacity-50"
        >
          ¿Fue por molestias?
        </button>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-amber-300">
            Por molestias · {PAIN_AREA_TEXT[area].label}
          </p>
          <button
            type="button"
            disabled={pending}
            onClick={() => save(null)}
            aria-label={`Quitar la marca de molestias de ${exerciseName}`}
            className="text-muted-foreground min-h-11 text-sm underline underline-offset-4 disabled:opacity-50"
          >
            Quitar
          </button>
        </div>
      )}
      <PainAreaSheet
        open={open}
        onOpenChange={setOpen}
        exerciseName={exerciseName}
        onPick={save}
      />
    </>
  );
}
