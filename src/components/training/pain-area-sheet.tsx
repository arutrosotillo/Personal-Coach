"use client";

import type { PainArea } from "@/core/enums";
import { PAIN_AREA_ORDER, PAIN_AREA_TEXT } from "@/core/training/pain-skip";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";

/** "¿Dónde te molesta?": elegir zona es todo lo que hay que hacer. */
export function PainAreaSheet({
  open,
  onOpenChange,
  exerciseName,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  exerciseName: string;
  onPick: (area: PainArea) => void;
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>¿Dónde te molesta?</DrawerTitle>
        </DrawerHeader>
        <div className="overflow-y-auto px-4 pb-8">
          <p className="text-muted-foreground mb-4 text-sm">
            {exerciseName} quedará como saltado por molestias: no cuenta como
            sesión a medias y la próxima vez no te subiré la carga.
          </p>
          <div className="grid grid-cols-2 gap-2">
            {PAIN_AREA_ORDER.map((area) => (
              <button
                key={area}
                type="button"
                onClick={() => onPick(area)}
                className="bg-secondary min-h-12 rounded-xl px-3 text-sm font-medium"
              >
                {PAIN_AREA_TEXT[area].label}
              </button>
            ))}
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
