import { describe, expect, it } from "vitest";

import { PainArea } from "@/core/enums";
import {
  effectivePlannedSets,
  PAIN_AREA_ORDER,
  summarizePainSkips,
  type PainSkipRecord,
} from "@/core/training/pain-skip";
import type { ProgressionSuggestion } from "@/core/training/progression";
import { applyRecoveryVeto, painSkipVeto } from "@/core/training/veto";

const HOY = "2026-12-19";

function salto(overrides: Partial<PainSkipRecord> = {}): PainSkipRecord {
  return {
    sessionId: "s1",
    localDate: HOY,
    area: "ELBOW",
    exerciseName: "Press francés",
    ...overrides,
  };
}

describe("effectivePlannedSets", () => {
  it("sin molestias, lo previsto es lo previsto", () => {
    expect(
      effectivePlannedSets({
        plannedSets: 4,
        loggedSets: 1,
        painSkipArea: null,
      }),
    ).toBe(4);
  });

  it("saltado por molestias, lo previsto pasa a ser lo que se hizo", () => {
    const base = { plannedSets: 4, painSkipArea: "ELBOW" as const };
    expect(effectivePlannedSets({ ...base, loggedSets: 0 })).toBe(0);
    expect(effectivePlannedSets({ ...base, loggedSets: 2 })).toBe(2);
  });
});

describe("summarizePainSkips", () => {
  it("una vez es un día suelto: se anota sin alarmar", () => {
    const [codo, ...resto] = summarizePainSkips(
      [salto(), salto({ exerciseName: "Fondos" })],
      HOY,
    );
    expect(resto).toHaveLength(0);
    expect(codo.sessions).toBe(1);
    expect(codo.reasonCode).toBe("PAIN_SKIP_ONCE");
    expect(codo.message).toContain("Press francés y Fondos");
    expect(codo.message).toContain("el codo");
  });

  it("la misma zona en dos sesiones ya pide cambiar el ejercicio", () => {
    const [codo] = summarizePainSkips(
      [salto(), salto({ sessionId: "s0", localDate: "2026-12-12" })],
      HOY,
    );
    expect(codo.sessions).toBe(2);
    expect(codo.repeated).toBe(true);
    expect(codo.reasonCode).toBe("PAIN_SKIP_REPEATED");
    expect(codo.message).toContain("2 sesiones");
    expect(codo.message).toContain("sustituir");
  });

  it("lo que queda fuera de la ventana no cuenta", () => {
    expect(
      summarizePainSkips([salto({ localDate: "2026-11-01" })], HOY),
    ).toEqual([]);
  });
});

it("toda zona del enum se puede elegir", () => {
  expect([...PAIN_AREA_ORDER].sort()).toEqual([...PainArea.options].sort());
});

describe("painSkipVeto", () => {
  const subida = {
    action: "INCREASE_LOAD",
    reasonCode: "TOP_OF_RANGE",
    suggestedWeightKg: 32.5,
    suggestedReps: 8,
    setTargets: [8, 8, 8],
    explanation: "",
    signals: [],
    confidence: "HIGH",
    numbers: { pesoRef: 30 },
  } as unknown as ProgressionSuggestion;

  it("al volver de una molestia no sube la carga, y dice por qué", () => {
    const r = applyRecoveryVeto(
      subida,
      painSkipVeto({ localDate: "2026-12-12", area: "ELBOW" }),
    );
    expect(r.suggestedWeightKg).toBe(30);
    expect(r.reasonCode).toBe("RECOVERY_VETO");
    expect(r.explanation).toContain("molestias en el codo");
    expect(r.explanation).not.toContain("fatiga");
  });

  it("sin molestias anteriores no hay veto", () => {
    expect(applyRecoveryVeto(subida, painSkipVeto(null))).toBe(subida);
  });
});
