import { describe, expect, it } from "vitest";

import type { BodyFatAnalysis, MassDirection } from "@/core/body";
import type { PerformanceAssessment } from "@/core/insights";
import {
  bodyFatLine,
  compositionHeadline,
  relativeDay,
  strengthHeadline,
  syncLabel,
  WEIGHT_TREND_SHORT,
} from "@/lib/home-labels";

const HOY = "2026-12-19";

const grasa = (p: Partial<BodyFatAnalysis>): BodyFatAnalysis => ({
  status: "NOT_RECORDED",
  reasonCode: null,
  confidence: "LOW",
  changePp: null,
  minInterpretableChangePp: 2 as BodyFatAnalysis["minInterpretableChangePp"],
  latestPct: null,
  latestReliability: null,
  latestLocalDate: null,
  comparedReliability: null,
  excludedByReliability: 0,
  spanDays: null,
  measurementsUsed: 0,
  trendAvailableFrom: null,
  composition: null,
  series: [],
  ...p,
});

describe("bodyFatLine: un cambio, nunca una cifra", () => {
  it("sin lecturas no hay línea: la portada no reserva hueco", () => {
    expect(bodyFatLine(grasa({}), HOY)).toBeNull();
  });

  it("recién estrenada la báscula, dice desde cuándo habrá tendencia", () => {
    const linea = bodyFatLine(
      grasa({
        status: "INSUFFICIENT_DATA",
        trendAvailableFrom: "2027-01-16",
      }),
      HOY,
    );
    expect(linea).toEqual({
      value: "Midiendo",
      detail: "Tendencia a partir del 16 ene 2027",
    });
  });

  it("si esa fecha ya pasó, no promete una fecha vieja", () => {
    const linea = bodyFatLine(
      grasa({
        status: "INSUFFICIENT_DATA",
        trendAvailableFrom: "2026-12-01",
      }),
      HOY,
    );
    expect(linea?.detail).toBe("Faltan lecturas para ver una tendencia");
  });

  it("un cambio real se da en puntos y con su plazo", () => {
    const linea = bodyFatLine(
      grasa({ status: "DECREASING", changePp: -2.3, spanDays: 42 }),
      HOY,
    );
    expect(linea).toEqual({
      value: "Bajando",
      detail: "−2,3 puntos en 6 semanas",
    });
  });

  it("por debajo del error de la báscula no insinúa dirección", () => {
    const linea = bodyFatLine(
      grasa({ status: "NOT_INTERPRETABLE", changePp: -1.2, spanDays: 35 }),
      HOY,
    );
    expect(linea?.value).toBe("Sin cambio claro");
    expect(`${linea?.value} ${linea?.detail}`).not.toMatch(/baj|sub|−|\+/i);
  });
});

describe("compositionHeadline: grasa o masa magra, nunca «músculo»", () => {
  const reparto = (fat: MassDirection, lean: MassDirection) => ({
    weightChangeKg: 0,
    fatChangeKg: 0,
    leanChangeKg: 0,
    minInterpretableChangeKg: 1.5,
    fat,
    lean,
  });

  it("si nada supera el error, no hay titular", () => {
    expect(compositionHeadline(null)).toBeNull();
    expect(compositionHeadline(reparto("HELD", "HELD"))).toBeNull();
  });

  it("nombra la parte que se ha movido", () => {
    expect(compositionHeadline(reparto("DOWN", "HELD"))).toBe(
      "Lo que has perdido es sobre todo grasa",
    );
    expect(compositionHeadline(reparto("HELD", "UP"))).toBe(
      "Lo que has ganado es sobre todo masa magra",
    );
  });

  it("la báscula no separa músculo de agua, y el texto tampoco", () => {
    const todas = ["UP", "DOWN", "HELD"] as const;
    for (const fat of todas)
      for (const lean of todas)
        expect(compositionHeadline(reparto(fat, lean)) ?? "").not.toMatch(
          /músculo/i,
        );
  });
});

describe("textos cortos", () => {
  it("sin tendencia afirmable no se insinúa dirección", () => {
    for (const s of ["INSUFFICIENT_DATA", "INCONCLUSIVE"] as const) {
      expect(WEIGHT_TREND_SHORT[s]).not.toMatch(/baj|sub/i);
    }
  });

  it("relativeDay", () => {
    expect(relativeDay(HOY, HOY)).toBe("Hoy");
    expect(relativeDay("2026-12-18", HOY)).toBe("Ayer");
    expect(relativeDay("2026-12-10", HOY)).toBe("10 dic");
  });

  it("syncLabel", () => {
    const now = new Date("2026-12-19T10:00:00Z");
    const hace = (min: number) => new Date(now.getTime() - min * 60_000);
    expect(syncLabel(null, now)).toBe("Withings conectada");
    expect(syncLabel(hace(1), now)).toBe("Withings al día");
    expect(syncLabel(hace(35), now)).toBe("Withings hace 35 min");
    expect(syncLabel(hace(180), now)).toBe("Withings hace 3 h");
    expect(syncLabel(hace(60 * 24), now)).toBe("Withings hace 1 día");
  });

  it("una descarga reciente se dice: no es una caída", () => {
    const base = {
      judged: 5,
      improving: 1,
      stable: 1,
      declining: 3,
      notJudged: 0,
      recentDeload: true,
      variants: [],
    };
    const texto = strengthHeadline({
      ...base,
      trend: "STABLE",
      reasonCode: "DELOAD_IN_WINDOW",
    } satisfies PerformanceAssessment);
    expect(texto).toMatch(/descarga/);
  });
});
