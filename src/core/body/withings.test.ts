import { describe, expect, it } from "vitest";

import { analyzeBody, pctPoints } from "@/core/body";
import {
  dailyScaleReadings,
  type WithingsMeasureGroup,
} from "@/core/body/withings";
import { addDays } from "@/core/dates";

const MADRID = "Europe/Madrid";

function pesaje(
  iso: string,
  weightG: number | null,
  fat: number | null = null,
  overrides: Partial<WithingsMeasureGroup> = {},
): WithingsMeasureGroup {
  return {
    date: Date.parse(iso) / 1000,
    attrib: 0,
    category: 1,
    measures: [
      ...(weightG === null ? [] : [{ type: 1, value: weightG, unit: -3 }]),
      ...(fat === null ? [] : [{ type: 6, value: fat * 1000, unit: -3 }]),
    ],
    ...overrides,
  };
}

describe("dailyScaleReadings", () => {
  it("una cuenta sin pesajes no es un error", () => {
    expect(dailyScaleReadings([], MADRID)).toEqual([]);
  });

  it("aplica el exponente y redondea a un decimal", () => {
    expect(
      dailyScaleReadings(
        [pesaje("2026-12-19T06:42:00Z", 81_470, 17.43)],
        MADRID,
      ),
    ).toEqual([{ localDate: "2026-12-19", weightKg: 81.5, bodyFatPct: 17.4 }]);
  });

  it("gana el primer pesaje del día, aunque lleguen desordenados", () => {
    const [dia] = dailyScaleReadings(
      [
        pesaje("2026-12-19T20:00:00Z", 83_000, 19),
        pesaje("2026-12-19T06:42:00Z", 81_400),
      ],
      MADRID,
    );
    expect(dia.weightKg).toBe(81.4);
    // El % graso no se midió por la mañana: vale el del siguiente pesaje.
    expect(dia.bodyFatPct).toBe(19);
  });

  it("el día es el del usuario, no el de UTC", () => {
    const [dia] = dailyScaleReadings(
      [pesaje("2026-12-18T23:30:00Z", 81_000)],
      MADRID,
    );
    expect(dia.localDate).toBe("2026-12-19");
  });

  it("descarta lo ambiguo, lo tecleado al darse de alta, los objetivos y lo imposible", () => {
    expect(
      dailyScaleReadings(
        [
          pesaje("2026-12-19T06:00:00Z", 62_000, null, { attrib: 1 }),
          pesaje("2026-12-19T06:01:00Z", 80_000, null, { attrib: 4 }),
          pesaje("2026-12-19T06:02:00Z", 75_000, null, { category: 2 }),
          pesaje("2026-12-19T06:03:00Z", 4_000),
        ],
        MADRID,
      ),
    ).toEqual([]);
  });
});

describe("tendencia del % graso con una lectura diaria", () => {
  const HOY = "2026-12-19";
  /** Baja de `desde` a `hasta` en 42 días, con un rebote de ±1,5 alterno. */
  const serie = (desde: number, hasta: number) =>
    Array.from({ length: 43 }, (_, i) => ({
      localDate: addDays(HOY, i - 42),
      weightKg: null,
      waistCm: null,
      waistProtocol: null,
      bodyFatPct: pctPoints(
        desde + ((hasta - desde) * i) / 42 + (i % 2 === 0 ? 1.5 : -1.5),
      ),
      bodyFatReliability: "SMART_SCALE" as const,
    }));

  it("no inventa un cambio a partir de un día raro", () => {
    const medidas = serie(18, 18);
    medidas[42] = { ...medidas[42], bodyFatPct: pctPoints(22) };
    const { bodyFat } = analyzeBody({
      measurements: medidas,
      todayLocalDate: HOY,
      goal: null,
    });
    expect(bodyFat.status).toBe("NOT_INTERPRETABLE");
    expect(bodyFat.reasonCode).toBe("BODY_FAT_CHANGE_BELOW_ERROR");
  });

  it("ve una bajada real por debajo del ruido diario", () => {
    const { bodyFat } = analyzeBody({
      measurements: serie(21, 17),
      todayLocalDate: HOY,
      goal: null,
    });
    expect(bodyFat.status).toBe("DECREASING");
    expect(bodyFat.changePp).toBeLessThan(-3);
    expect(bodyFat.confidence).toBe("LOW");
  });
});
