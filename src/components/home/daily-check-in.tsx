"use client";

import { Check, Ruler, Scale, Utensils } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { ToneIcon } from "@/components/home/home-card";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatNumber } from "@/lib/body-labels";
import { formatKcal } from "@/lib/cycle-labels";
import { parseDecimalInput } from "@/lib/decimal-input";
import { saveQuickWeightAction } from "@/server/actions/body.action";
import {
  clearIntakeAction,
  saveIntakeAction,
} from "@/server/actions/intake.action";

/**
 * El check-in del día: peso y comida, dos filas que se tocan.
 *
 * Con la báscula conectada el peso llega solo y esta fila únicamente lo
 * confirma; escribirlo a mano sigue estando a un toque para el día que no hay
 * báscula. Los formularios viven en una hoja aparte para que la pantalla de
 * inicio se lea sin campos a medio rellenar.
 *
 * El estado guardado viene SIEMPRE del servidor (las acciones revalidan "/"):
 * así un pesaje que llega de la báscula aparece sin sincronizar copias.
 */

interface Intake {
  localDate: string;
  kcal: number;
  proteinG: number | null;
}

export interface DailyCheckInProps {
  todayLocalDate: string;
  yesterdayLocalDate: string;
  weightKg: number | null;
  scaleConnected: boolean;
  today: Intake | null;
  yesterday: Intake | null;
  targetKcal: number | null;
  targetProteinG: number | null;
  /** Ya toca la medida quincenal de cintura. */
  waistDue: boolean;
}

export function DailyCheckIn(props: DailyCheckInProps) {
  const [open, setOpen] = useState(false);
  // Aparte de `open` para que la hoja no se vacíe mientras se cierra.
  const [form, setForm] = useState<"weight" | "intake">("weight");
  const show = (next: "weight" | "intake") => {
    setForm(next);
    setOpen(true);
  };
  const { weightKg, scaleConnected, today } = props;

  return (
    <section data-slot="card" className="bg-card rounded-2xl">
      <h2 className="px-4 pt-4 text-sm font-medium">Check-in de hoy</h2>
      <ul className="divide-border divide-y px-4">
        <Row
          icon={<ToneIcon icon={Scale} tone="weight" />}
          label="Peso"
          done={weightKg !== null}
          value={
            weightKg !== null
              ? `${formatNumber(weightKg)} kg`
              : scaleConnected
                ? "Súbete a la báscula"
                : "Anotar"
          }
          action={weightKg !== null ? "Corregir peso" : "Anotar peso"}
          onClick={() => show("weight")}
        />
        <Row
          icon={<ToneIcon icon={Utensils} tone="food" />}
          label="Comida"
          done={today !== null}
          value={
            today !== null
              ? `${formatKcal(today.kcal)} kcal${today.proteinG !== null ? ` · ${today.proteinG} g prot.` : ""}`
              : "Anotar"
          }
          action={today !== null ? "Corregir comida" : "Anotar comida"}
          onClick={() => show("intake")}
        />
        {props.waistDue ? (
          <li>
            <Link
              href="/progress#medidas"
              className="flex min-h-14 items-center gap-3 py-2"
            >
              <ToneIcon icon={Ruler} tone="weight" />
              <span className="flex-1">Cintura</span>
              <span className="text-muted-foreground text-sm">
                Toca medirla
              </span>
            </Link>
          </li>
        ) : null}
      </ul>

      {/* La hoja desmonta su contenido al cerrarse: cada vez que se abre, el
          formulario arranca con lo guardado. */}
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent>
          {form === "weight" ? (
            <WeightForm {...props} onDone={() => setOpen(false)} />
          ) : (
            <IntakeForm {...props} onDone={() => setOpen(false)} />
          )}
        </DrawerContent>
      </Drawer>
    </section>
  );
}

function Row({
  icon,
  label,
  value,
  done,
  action,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  done: boolean;
  /** Qué hace el botón, para quien no ve la fila. */
  action: string;
  onClick: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-label={`${action}: ${value}`}
        className="flex min-h-14 w-full items-center gap-3 py-2 text-left"
      >
        {icon}
        <span className="flex-1">{label}</span>
        <span
          className={
            done
              ? "tnum flex items-center gap-1.5 font-medium"
              : "text-muted-foreground text-sm"
          }
        >
          {value}
          {done ? (
            <Check className="text-muted-foreground size-4" aria-hidden />
          ) : null}
        </span>
      </button>
    </li>
  );
}

function WeightForm({
  todayLocalDate,
  weightKg,
  scaleConnected,
  onDone,
}: DailyCheckInProps & { onDone: () => void }) {
  const [draft, setDraft] = useState(
    weightKg === null ? "" : String(weightKg).replace(".", ","),
  );
  const [pending, startTransition] = useTransition();

  function save() {
    const value = parseDecimalInput(draft);
    if (value === null) {
      toast.error("Escribe tu peso en kg.");
      return;
    }
    startTransition(async () => {
      const result = await saveQuickWeightAction({
        localDate: todayLocalDate,
        weightKg: value,
      });
      if (!result.ok) {
        toast.error(result.error ?? "No se pudo guardar el peso.");
        return;
      }
      toast.success(
        `Peso de hoy guardado: ${formatNumber(result.weightKg ?? value)} kg.`,
      );
      onDone();
    });
  }

  return (
    <form
      className="flex flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <DrawerHeader>
        <DrawerTitle>Peso de hoy</DrawerTitle>
      </DrawerHeader>
      <div className="space-y-4 px-4 pt-4 pb-8">
        <div className="relative">
          <Label htmlFor="quick-weight" className="sr-only">
            Peso (kg)
          </Label>
          <Input
            id="quick-weight"
            // `decimal` y no `numeric`: en iOS saca el teclado con coma.
            inputMode="decimal"
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            placeholder="82,4"
            value={draft}
            disabled={pending}
            onChange={(e) => setDraft(e.target.value)}
            className="tnum h-16 text-center text-3xl font-semibold md:text-3xl"
          />
          <span className="text-muted-foreground absolute inset-y-0 right-4 flex items-center">
            kg
          </span>
        </div>
        <p className="text-muted-foreground text-center text-xs">
          {scaleConnected
            ? "Lo que escribas aquí manda sobre la báscula."
            : "Mejor por la mañana, antes de desayunar: así comparas siempre lo mismo."}
        </p>
        <Button
          type="submit"
          className="min-h-12 w-full"
          disabled={pending || draft.trim() === ""}
        >
          Guardar
        </Button>
      </div>
    </form>
  );
}

const parseIntOrNull = (value: string): number | null => {
  const digits = value.replace(/[^\d]/g, "");
  return digits === "" ? null : Number(digits);
};

function IntakeForm({
  todayLocalDate,
  yesterdayLocalDate,
  today,
  yesterday,
  targetKcal,
  targetProteinG,
  onDone,
}: DailyCheckInProps & { onDone: () => void }) {
  const [day, setDay] = useState<"today" | "yesterday">("today");
  const saved = day === "today" ? today : yesterday;
  const localDate = day === "today" ? todayLocalDate : yesterdayLocalDate;
  const [kcal, setKcal] = useState(today ? String(today.kcal) : "");
  const [protein, setProtein] = useState(
    today?.proteinG != null ? String(today.proteinG) : "",
  );
  const [pending, startTransition] = useTransition();

  function switchDay(next: "today" | "yesterday") {
    const entry = next === "today" ? today : yesterday;
    setDay(next);
    setKcal(entry ? String(entry.kcal) : "");
    setProtein(entry?.proteinG != null ? String(entry.proteinG) : "");
  }

  function save() {
    const kcalValue = parseIntOrNull(kcal);
    if (kcalValue === null) {
      toast.error("Escribe las kcal del día.");
      return;
    }
    startTransition(async () => {
      const result = await saveIntakeAction({
        localDate,
        kcal: kcalValue,
        proteinG: parseIntOrNull(protein),
      });
      if (!result.ok) {
        toast.error(result.error ?? "No se pudo guardar.");
        return;
      }
      toast.success(
        `${day === "today" ? "Hoy" : "Ayer"}: ${formatKcal(kcalValue)} kcal guardadas.`,
      );
      onDone();
    });
  }

  function clear() {
    startTransition(async () => {
      const result = await clearIntakeAction(localDate);
      if (!result.ok) {
        toast.error(result.error ?? "No se pudo borrar.");
        return;
      }
      onDone();
    });
  }

  return (
    <form
      className="flex flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <DrawerHeader>
        <DrawerTitle>Lo que has comido</DrawerTitle>
      </DrawerHeader>
      <div className="space-y-4 px-4 pt-4 pb-8">
        <div
          role="group"
          aria-label="Día"
          className="bg-muted grid grid-cols-2 rounded-xl p-1"
        >
          {(["today", "yesterday"] as const).map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={day === d}
              disabled={pending}
              onClick={() => switchDay(d)}
              className={`min-h-11 rounded-lg ${day === d ? "bg-background text-foreground" : "text-muted-foreground"}`}
            >
              {d === "today" ? "Hoy" : "Ayer"}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="intake-kcal" className="mb-1.5 block text-xs">
              kcal del día
            </Label>
            <Input
              id="intake-kcal"
              inputMode="numeric"
              type="text"
              autoComplete="off"
              placeholder={targetKcal ? formatKcal(targetKcal) : "2.200"}
              value={kcal}
              disabled={pending}
              onChange={(e) => setKcal(e.target.value)}
              className="tnum h-12 text-lg"
            />
          </div>
          <div>
            <Label htmlFor="intake-protein" className="mb-1.5 block text-xs">
              Proteína (g), opcional
            </Label>
            <Input
              id="intake-protein"
              inputMode="numeric"
              type="text"
              autoComplete="off"
              placeholder={targetProteinG ? String(targetProteinG) : "150"}
              value={protein}
              disabled={pending}
              onChange={(e) => setProtein(e.target.value)}
              className="tnum h-12 text-lg"
            />
          </div>
        </div>
        <p className="text-muted-foreground text-xs">
          Opcional. Con unas semanas apuntadas, tu mantenimiento se calcula con
          lo que comes de verdad y no con tu objetivo.
        </p>
        <Button
          type="submit"
          className="min-h-12 w-full"
          disabled={pending || kcal.trim() === ""}
        >
          Guardar
        </Button>
        {saved !== null ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full"
            disabled={pending}
            onClick={clear}
          >
            Borrar este registro
          </Button>
        ) : null}
      </div>
    </form>
  );
}
