import { describe, expect, it } from "vitest";

import { kg, type BodyMeasurementPoint } from "@/core/body";
import { addDays } from "@/core/dates";
import {
  deficitPerformanceHint,
  evaluateCalorieAdjustment,
  type CalorieAdjustmentInput,
} from "@/core/nutrition/calorie-adjustment";

// ── Fixtures ────────────────────────────────────────────────────────────────

const START = "2026-06-01";

/** Ruido determinista de ±0,5 kg: nunca `Math.random` en un test de motor. */
const noise = (i: number, amp = 1) =>
  amp * (0.35 * Math.sin(i * 1.7) + 0.15 * Math.cos(i * 0.9));

function point(localDate: string, weight: number): BodyMeasurementPoint {
  return {
    localDate,
    weightKg: kg(Math.round(weight * 10) / 10),
    waistCm: null,
    waistProtocol: null,
    bodyFatPct: null,
    bodyFatReliability: null,
  };
}

/**
 * Serie diaria desde START. `slopeAt(i)` da la pendiente (kg/día) del día i,
 * para poder simular estancamientos y cambios de ritmo.
 */
function series(
  days: number,
  slopeAt: (i: number) => number,
  { startKg = 80, every = 1, noiseAmp = 1 } = {},
): BodyMeasurementPoint[] {
  const out: BodyMeasurementPoint[] = [];
  let w = startKg;
  for (let i = 0; i < days; i++) {
    if (i > 0) w += slopeAt(i);
    if (i % every === 0)
      out.push(point(addDays(START, i), w + noise(i, noiseAmp)));
  }
  return out;
}

function input(
  measurements: BodyMeasurementPoint[],
  today: string,
  overrides: Partial<CalorieAdjustmentInput> = {},
): CalorieAdjustmentInput {
  return {
    todayLocalDate: today,
    sex: "MALE",
    ageYears: 34,
    heightCm: 178,
    goal: {
      type: "FAT_LOSS",
      strategy: "FAT_LOSS_MUSCLE_PRESERVATION",
      weeklyRatePct: -0.5,
      startWeightKg: kg(80),
      targetWeightKg: kg(75),
      startDate: START,
    },
    measurements,
    currentTarget: {
      kcal: 2150,
      proteinG: 179,
      fatG: 65,
      carbsG: 212,
      effectiveFrom: START,
    },
    lastChange: null,
    lastRejectedLocalDate: null,
    ...overrides,
  };
}

/** −0,4 kg/sem (≈ −0,5 % de 80 kg) cuatro semanas y después plano. */
const lossThenFlat = (i: number) => (i < 28 ? -0.4 / 7 : 0);

// ── Tests ───────────────────────────────────────────────────────────────────

describe("evaluateCalorieAdjustment", () => {
  it("datos reales con pesajes espaciados: no opina (R1)", () => {
    const raw: [string, number][] = [
      ["2026-08-31", 81.2],
      ["2026-09-02", 81],
      ["2026-09-07", 80.6],
      ["2026-09-08", 80.4],
      ["2026-09-09", 79.9],
      ["2026-09-10", 80.3],
      ["2026-09-15", 79.6],
      ["2026-09-17", 79.7],
      ["2026-09-22", 78.7],
      ["2026-09-24", 78.7],
      ["2026-09-26", 78.8],
    ];
    const r = evaluateCalorieAdjustment(
      input(
        raw.map(([d, w]) => point(d, w)),
        "2026-10-03",
        {
          goal: { ...input([], START).goal!, startDate: "2026-08-31" },
        },
      ),
    );
    expect(r.action).toBe("HOLD");
    expect(r.reasonCode).toBe("INSUFFICIENT_DATA");
    expect(r.ruleId).toBe("R1");
    expect(r.proposal).toBeNull();
  });

  it("las dos primeras semanas no se ajusta (R4a)", () => {
    const r = evaluateCalorieAdjustment(
      input(
        series(10, () => 0),
        addDays(START, 10),
      ),
    );
    expect(r.reasonCode).toBe("INITIAL_PHASE");
    expect(r.daysOnPhase).toBe(10);
    expect(r.nextEligibleLocalDate).toBe(addDays(START, 14));
  });

  it("al ritmo del objetivo: mantener (R6)", () => {
    const r = evaluateCalorieAdjustment(
      input(
        series(42, () => -0.4 / 7),
        addDays(START, 41),
      ),
    );
    expect(r.reasonCode).toBe("ON_TRACK");
    expect(r.action).toBe("HOLD");
    expect(r.now!.ratio).toBeGreaterThan(0.6);
    expect(r.now!.ratio).toBeLessThan(1.4);
    expect(r.explanation).toContain("kg/semana");
  });

  it("estancado dos lecturas seguidas: propone −100 kcal desde los carbohidratos (R7b)", () => {
    const today = addDays(START, 69);
    const r = evaluateCalorieAdjustment(input(series(70, lossThenFlat), today));

    expect(r.reasonCode).toBe("STALLED_CONFIRMED");
    expect(r.ruleId).toBe("R7b");
    expect(r.action).toBe("ADJUST");
    expect(r.proposal).toEqual({
      kcal: 2050,
      proteinG: 179,
      fatG: 65,
      carbsG: 187,
      deltaKcal: -100,
      direction: "DOWN",
      clampedToFloor: false,
    });
    expect(r.now!.pace).toBe("STALLED");
    expect(r.weekAgo!.pace).toBe("STALLED");
    // Nunca confianza alta: la ingesta no se mide.
    expect(r.confidence).not.toBe("HIGH");
    expect(r.explanation).toContain("2150 kcal");
    expect(r.explanation).toContain("Antes de aceptar");
  });

  it("nunca por una sola semana: el primer día estancado solo avisa", () => {
    const data = series(80, lossThenFlat);
    let firstStalled: string | null = null;
    let firstAdjust: string | null = null;
    for (let d = 14; d < 80; d++) {
      const today = addDays(START, d);
      const r = evaluateCalorieAdjustment(input(data, today));
      if (firstStalled === null && r.now?.pace === "STALLED") {
        firstStalled = today;
        expect(r.reasonCode).toBe("STALLED_FIRST_WEEK");
        expect(r.action).toBe("HOLD");
      }
      if (firstAdjust === null && r.action === "ADJUST") firstAdjust = today;
    }
    expect(firstStalled).not.toBeNull();
    expect(firstAdjust).not.toBeNull();
    expect(firstAdjust! >= addDays(firstStalled!, 7)).toBe(true);
  });

  it("ratio bajo pero con margen que aún admite el objetivo: no se ajusta (R1b)", () => {
    // Pesajes cada 2 días y con mucho ruido (±4 kg): el intervalo es ancho.
    const data = series(60, lossThenFlat, { every: 2, noiseAmp: 8 });
    const r = evaluateCalorieAdjustment(input(data, addDays(START, 57)));
    expect(r.action).toBe("HOLD");
    expect(r.reasonCode).toBe("UNCONFIRMED_SLOW");
    // El ratio es bajo, pero el mejor caso del intervalo supera el objetivo.
    expect(r.now!.ratio).toBeLessThan(0.5);
    expect(r.now!.fastestPlausibleRatio).toBeGreaterThan(1);
    expect(r.proposal).toBeNull();
  });

  it("enfriamiento: misma dirección hace menos de 14 días (R3)", () => {
    const today = addDays(START, 69);
    const r = evaluateCalorieAdjustment(
      input(series(70, lossThenFlat), today, {
        lastChange: { localDate: addDays(today, -10), direction: "DOWN" },
      }),
    );
    expect(r.reasonCode).toBe("COOLDOWN");
    expect(r.nextEligibleLocalDate).toBe(addDays(today, 4));
  });

  it("enfriamiento: dirección contraria solo exige 7 días", () => {
    const today = addDays(START, 69);
    const r = evaluateCalorieAdjustment(
      input(series(70, lossThenFlat), today, {
        lastChange: { localDate: addDays(today, -10), direction: "UP" },
      }),
    );
    expect(r.reasonCode).toBe("STALLED_CONFIRMED");
    expect(r.proposal!.kcal).toBe(2050);
  });

  it("tras un 'ahora no' espera una semana", () => {
    const today = addDays(START, 69);
    const r = evaluateCalorieAdjustment(
      input(series(70, lossThenFlat), today, {
        lastRejectedLocalDate: addDays(today, -3),
      }),
    );
    expect(r.reasonCode).toBe("SNOOZED");
    expect(r.nextEligibleLocalDate).toBe(addDays(today, 4));
  });

  it("en el suelo de seguridad no propone bajar (R0)", () => {
    const today = addDays(START, 69);
    const r = evaluateCalorieAdjustment(
      input(series(70, lossThenFlat), today, {
        currentTarget: {
          kcal: 1625,
          proteinG: 170,
          fatG: 50,
          carbsG: 120,
          effectiveFrom: START,
        },
      }),
    );
    // BMR Mifflin sobre el peso suavizado actual (~78,4 kg, 178 cm, 34 a, H)
    // ≈ 1.732 → ×0,9 = 1.559 → redondeado hacia arriba a 1.575.
    expect(r.floorKcal).toBe(1575);
    expect(r.action).toBe("ADJUST");
    expect(r.proposal!.kcal).toBe(1575);
    expect(r.proposal!.clampedToFloor).toBe(true);

    const atFloor = evaluateCalorieAdjustment(
      input(series(70, lossThenFlat), today, {
        currentTarget: {
          kcal: 1575,
          proteinG: 170,
          fatG: 50,
          carbsG: 117,
          effectiveFrom: START,
        },
      }),
    );
    expect(atFloor.reasonCode).toBe("AT_FLOOR");
    expect(atFloor.proposal).toBeNull();
  });

  it("pérdida excesiva confirmada: propone +100 kcal (R5)", () => {
    // −1,2 kg/sem a 80 kg: más que max(0,8 kg = 1 % del peso, 1,5 × 0,4).
    const r = evaluateCalorieAdjustment(
      input(
        series(50, () => -1.2 / 7, { noiseAmp: 0.5 }),
        addDays(START, 49),
      ),
    );
    expect(r.reasonCode).toBe("EXCESSIVE_CONFIRMED");
    expect(r.proposal!.kcal).toBe(2250);
    expect(r.proposal!.direction).toBe("UP");
    expect(r.proposal!.carbsG).toBe(237);
  });

  // v2: el mantenimiento ya tiene reglas propias (spec §10, banda ±1 %). Un
  // peso plano queda dentro de la banda: se dice en positivo y no se toca.
  it("objetivo de mantenimiento con peso estable: dentro de la banda, no se toca", () => {
    const r = evaluateCalorieAdjustment(
      input(
        series(50, () => 0),
        addDays(START, 49),
        {
          goal: {
            ...input([], START).goal!,
            type: "MAINTENANCE",
            strategy: "MAINTENANCE",
            weeklyRatePct: 0,
          },
        },
      ),
    );
    expect(r.policy).toBe("MAINTAIN");
    expect(r.reasonCode).toBe("IN_BAND");
    expect(r.action).toBe("HOLD");
    expect(r.proposal).toBeNull();
    expect(r.explanation).toContain("banda");
  });

  it("sin ciclo activo: no aplica", () => {
    const r = evaluateCalorieAdjustment(
      input(
        series(50, () => 0),
        addDays(START, 49),
        { goal: null },
      ),
    );
    expect(r.reasonCode).toBe("NOT_APPLICABLE_GOAL");
    expect(r.policy).toBe("NONE");
    expect(r.proposal).toBeNull();
  });

  // v2: la ganancia usa su propia política (docs/CYCLES.md §4). Perder peso
  // en plena fase de ganancia es un desvío FUERTE: se confirma a 7 días y el
  // paso es proporcional al desvío (aquí ~250 kcal → 60 % → tope de 150).
  it("volumen estancado: propone subir con paso proporcional", () => {
    const r = evaluateCalorieAdjustment(
      input(
        series(70, (i) => (i < 28 ? 0.15 / 7 : -0.05 / 7), { noiseAmp: 0.3 }),
        addDays(START, 69),
        {
          goal: {
            ...input([], START).goal!,
            type: "LEAN_GAIN",
            strategy: "LEAN_GAIN",
            weeklyRatePct: 0.25,
          },
        },
      ),
    );
    expect(r.policy).toBe("GAIN");
    expect(r.reasonCode).toBe("SLOW_CONFIRMED");
    expect(r.proposal!.direction).toBe("UP");
    expect(r.proposal!.kcal).toBe(2300);
    expect(r.proposal!.deltaKcal).toBe(150);
    // Las dos primeras semanas (agua y glucógeno) no entran en la tendencia.
    expect(r.trackingStartLocalDate).toBe(addDays(START, 14));
    expect(r.weekAgo!.pace).toBe("SLOW");
    expect(r.explanation).toContain("kcal/día");
  });
});

// ── R9: el rendimiento cae tras una descarga, en déficit ────────────────────

describe("R9 — rendimiento que cae tras una descarga en definición", () => {
  /** Diez semanas perdiendo −0,4 kg/sem, al ritmo: la báscula diría R6. */
  const DAYS = 70;
  const today = addDays(START, DAYS - 1);
  const steady = series(DAYS, () => -0.4 / 7);
  const declining = { trend: "DECLINING" as const, judged: 7, declining: 3 };
  const stable = { trend: "STABLE" as const, judged: 7, declining: 0 };
  /** Descarga terminada hace 24 días, dentro de esta definición. */
  const deload = addDays(today, -24);

  const withPerf = (
    perf: Partial<NonNullable<CalorieAdjustmentInput["deficitPerformance"]>>,
    overrides: Partial<CalorieAdjustmentInput> = {},
  ) =>
    evaluateCalorieAdjustment(
      input(steady, today, {
        deficitPerformance: {
          now: declining,
          weekAgo: declining,
          lastDeloadLocalDate: deload,
          ...perf,
        },
        ...overrides,
      }),
    );

  it("sin R9 la báscula diría 'vas al ritmo' (control)", () => {
    const r = evaluateCalorieAdjustment(input(steady, today));
    expect(r.reasonCode).toBe("ON_TRACK");
    expect(r.ruleId).toBe("R6");
  });

  it("confirmado en dos lecturas: propone subir 150 kcal, todo en carbohidratos (R9b)", () => {
    const r = withPerf({});
    expect(r.action).toBe("ADJUST");
    expect(r.ruleId).toBe("R9b");
    expect(r.reasonCode).toBe("DEFICIT_PERFORMANCE_CONFIRMED");
    expect(r.proposal!.deltaKcal).toBe(150);
    expect(r.proposal!.kcal).toBe(2300);
    expect(r.proposal!.direction).toBe("UP");
    expect(r.proposal!.proteinG).toBe(179);
    expect(r.proposal!.fatG).toBe(65);
    expect(r.proposal!.carbsG).toBeGreaterThan(212);
    // Heurística: nunca confianza alta.
    expect(r.confidence).not.toBe("HIGH");
    // La explicación lleva los números que la disparan.
    expect(r.explanation).toContain("3 de 7 ejercicios");
    expect(r.explanation).toContain("hace 24 días");
    expect(r.explanation).toContain("9 semanas en déficit");
    expect(r.explanation).toContain("sospecha, no un diagnóstico");
    expect(r.explanation).toContain("seguirías en déficit");
    expect(r.title).toBe("Subir a 2300 kcal");
  });

  it("primera lectura: avisa y espera una semana (R9)", () => {
    const r = withPerf({ weekAgo: stable });
    expect(r.action).toBe("HOLD");
    expect(r.ruleId).toBe("R9");
    expect(r.reasonCode).toBe("DEFICIT_PERFORMANCE_FIRST_READING");
    expect(r.proposal).toBeNull();
    expect(r.confidence).toBe("LOW");
    expect(r.nextEligibleLocalDate).toBe(addDays(today, 7));
    expect(r.explanation).toContain("subir 150 kcal");
  });

  it("sin descarga, la caída es asunto del motor de fatiga: no hay R9", () => {
    const r = withPerf({ lastDeloadLocalDate: null });
    expect(r.reasonCode).toBe("ON_TRACK");
  });

  it("descarga demasiado reciente: el rendimiento aún está volviendo", () => {
    const r = withPerf({ lastDeloadLocalDate: addDays(today, -10) });
    expect(r.reasonCode).toBe("ON_TRACK");
  });

  it("descarga demasiado antigua: una caída nueva es antes fatiga nueva", () => {
    const r = withPerf({ lastDeloadLocalDate: addDays(today, -50) });
    expect(r.reasonCode).toBe("ON_TRACK");
  });

  it("descarga anterior a esta definición: no cuenta", () => {
    const r = withPerf({ lastDeloadLocalDate: addDays(START, -3) });
    expect(r.reasonCode).toBe("ON_TRACK");
  });

  it("rendimiento estable: nada que decir", () => {
    const r = withPerf({ now: stable });
    expect(r.reasonCode).toBe("ON_TRACK");
  });

  it("demasiado pronto en la definición (< 6 semanas)", () => {
    const early = addDays(START, 34);
    const r = evaluateCalorieAdjustment(
      input(
        series(35, () => -0.4 / 7),
        early,
        {
          deficitPerformance: {
            now: declining,
            weekAgo: declining,
            lastDeloadLocalDate: addDays(early, -15),
          },
        },
      ),
    );
    expect(r.daysOnPhase).toBe(34);
    expect(r.ruleId).not.toMatch(/^R9/);
  });

  it("si la báscula no confirma pérdida, no hay déficit al que culpar", () => {
    const flat = series(DAYS, (i) => (i < 28 ? -0.4 / 7 : 0));
    const r = evaluateCalorieAdjustment(
      input(flat, today, {
        deficitPerformance: {
          now: declining,
          weekAgo: declining,
          lastDeloadLocalDate: deload,
        },
      }),
    );
    expect(r.ruleId).not.toMatch(/^R9/);
    expect(r.proposal?.direction).not.toBe("UP");
  });

  it("ya subiste tras la descarga: no propone otro pellizco (R9c)", () => {
    const raisedOn = addDays(deload, 3);
    const r = withPerf(
      {},
      { lastChange: { localDate: raisedOn, direction: "UP" } },
    );
    expect(r.action).toBe("HOLD");
    expect(r.ruleId).toBe("R9c");
    expect(r.reasonCode).toBe("DEFICIT_PERFORMANCE_ALREADY_RAISED");
    expect(r.explanation).toContain("Ya subiste las calorías hace 21 días");
    expect(r.explanation).toContain("cerrar la definición");
  });

  it("una subida ANTERIOR a la descarga no cuenta como intento", () => {
    const r = withPerf(
      {},
      { lastChange: { localDate: addDays(START, 20), direction: "UP" } },
    );
    expect(r.ruleId).toBe("R9b");
    expect(r.proposal!.deltaKcal).toBe(150);
  });

  it("un recorte reciente impone su enfriamiento (R3)", () => {
    const r = withPerf(
      {},
      { lastChange: { localDate: addDays(today, -3), direction: "DOWN" } },
    );
    expect(r.reasonCode).toBe("COOLDOWN");
    expect(r.proposal).toBeNull();
  });

  it("'ahora no' la silencia una semana", () => {
    const r = withPerf({}, { lastRejectedLocalDate: addDays(today, -2) });
    expect(r.reasonCode).toBe("SNOOZED");
  });

  it("si comes por debajo del objetivo, primero comer el que hay (R2)", () => {
    const intake = Array.from({ length: 28 }, (_, i) => ({
      localDate: addDays(today, -i),
      kcal: 1800,
      proteinG: 170,
    }));
    const r = withPerf({}, { intake });
    expect(r.reasonCode).toBe("ADHERENCE_GAP");
    expect(r.proposal).toBeNull();
  });
});

describe("deficitPerformanceHint — el aviso de R9 en /train", () => {
  const DAYS = 70;
  const today = addDays(START, DAYS - 1);
  const steady = series(DAYS, () => -0.4 / 7);
  const declining = { trend: "DECLINING" as const, judged: 7, declining: 3 };
  const run = (
    perf: Partial<NonNullable<CalorieAdjustmentInput["deficitPerformance"]>>,
    overrides: Partial<CalorieAdjustmentInput> = {},
  ) =>
    evaluateCalorieAdjustment(
      input(steady, today, {
        deficitPerformance: {
          now: declining,
          weekAgo: declining,
          lastDeloadLocalDate: addDays(today, -24),
          ...perf,
        },
        ...overrides,
      }),
    );

  it("confirmado: cita los números y la propuesta, y deja la decisión en Progreso", () => {
    const r = run({});
    expect(r.deficitPerformance).toMatchObject({
      daysSinceDeload: 24,
      declining: 3,
      judged: 7,
      weeksOnPhase: 9,
    });
    const hint = deficitPerformanceHint(r);
    expect(hint).toContain("hace 24 días");
    expect(hint).toContain("3 de 7 ejercicios");
    expect(hint).toContain("9 semanas en déficit");
    expect(hint).toContain("subir a 2300 kcal");
    expect(hint).toContain("tú decides");
  });

  it("primera lectura: avisa de que la propuesta llegará", () => {
    const hint = deficitPerformanceHint(run({ weekAgo: null }));
    expect(hint).toContain("la semana que viene");
  });

  it("ya subiste: sugiere valorar cerrar la definición", () => {
    const r = run(
      {},
      { lastChange: { localDate: addDays(today, -10), direction: "UP" } },
    );
    expect(r.reasonCode).toBe("DEFICIT_PERFORMANCE_ALREADY_RAISED");
    expect(deficitPerformanceHint(r)).toContain("cerrar la definición");
  });

  it("sin R9 no hay aviso, tampoco si R9b queda frenada por 'ahora no'", () => {
    expect(
      deficitPerformanceHint(run({ lastDeloadLocalDate: null })),
    ).toBeNull();
    const snoozed = run({}, { lastRejectedLocalDate: addDays(today, -2) });
    expect(snoozed.reasonCode).toBe("SNOOZED");
    expect(deficitPerformanceHint(snoozed)).toBeNull();
    expect(deficitPerformanceHint(null)).toBeNull();
  });
});
