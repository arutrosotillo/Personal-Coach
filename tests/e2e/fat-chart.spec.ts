import { expect, test } from "@playwright/test";
import { Client } from "pg";

import { e2eDatabaseUrl } from "./db-url";
import { onboard } from "./helpers/onboard";

/**
 * El % de grasa de la báscula junto al peso: mismo gráfico, panel propio, y
 * debajo qué parte del cambio de peso es grasa.
 *
 * Seis semanas de lecturas no se pueden teclear en un test, así que entran
 * directas en la base E2E (siempre local: lo garantiza `e2eDatabaseUrl`).
 */

const DIAS = 60;

async function conBase<T>(fn: (db: Client) => Promise<T>): Promise<T> {
  const db = new Client({ connectionString: e2eDatabaseUrl() });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

/** Día local de hace `n` días, contado desde la medición del onboarding. */
function haceDias(hoy: string, n: number): string {
  const d = new Date(`${hoy}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

test.afterAll(async () => {
  // El resto de specs esperan el historial tal y como lo deja el onboarding.
  await conBase(async (db) => {
    await db.query(`DELETE FROM "BodyMeasurement" WHERE id LIKE 'e2e-fat-%'`);
    await db.query(
      `UPDATE "BodyMeasurement" SET "bodyFatPct" = NULL, "bodyFatReliability" = NULL WHERE "bodyFatReliability" = 'SMART_SCALE'`,
    );
  });
});

test("peso y % de grasa en la misma gráfica, y qué parte es grasa", async ({
  page,
}) => {
  await onboard(page);
  await conBase(async (db) => {
    const { rows } = await db.query<{
      id: string;
      profileId: string;
      localDate: string;
    }>(
      `SELECT id, "profileId", "localDate" FROM "BodyMeasurement" ORDER BY "localDate" DESC LIMIT 1`,
    );
    const { id, profileId, localDate: hoy } = rows[0];
    await db.query(
      `UPDATE "Goal" SET "startDate" = $1 WHERE "profileId" = $2 AND status = 'ACTIVE'`,
      [haceDias(hoy, DIAS), profileId],
    );
    // 88 kg al 24 % → 84 kg al 20,5 %, con el vaivén diario de una báscula.
    for (let n = DIAS; n >= 0; n--) {
      const avance = (DIAS - n) / DIAS;
      const peso = 88 - 4 * avance + Math.sin(n * 1.7) * 0.4;
      const grasa = 24 - 3.5 * avance + Math.cos(n * 2.3) * 0.6;
      const valores = [peso.toFixed(1), grasa.toFixed(1)];
      if (n === 0) {
        await db.query(
          `UPDATE "BodyMeasurement" SET "weightKg" = $1, "bodyFatPct" = $2, "bodyFatReliability" = 'SMART_SCALE' WHERE id = $3`,
          [...valores, id],
        );
      } else {
        await db.query(
          `INSERT INTO "BodyMeasurement" (id, "profileId", "localDate", "weightKg", "bodyFatPct", "bodyFatReliability") VALUES ($1, $2, $3, $4, $5, 'SMART_SCALE')`,
          [`e2e-fat-${n}`, profileId, haceDias(hoy, n), ...valores],
        );
      }
    }
  });

  await page.goto("/progress");
  const grafica = page.getByRole("img", { name: /^Curva de peso/ });
  await expect(grafica).toHaveAccessibleName(
    /lecturas del porcentaje de grasa/,
  );
  await expect(grafica.getByText("Grasa (%)")).toBeVisible();

  // Tocar un día da las dos cifras de ese día.
  const caja = (await grafica.boundingBox())!;
  await grafica.hover({ position: { x: caja.width / 2, y: 60 } });
  await expect(page.getByText(/% grasa$/).first()).toBeVisible();

  // El periodo recorta la curva, no la tabla accesible.
  const filas = page.getByRole("table", { name: "Pesajes registrados" });
  await page.getByRole("button", { name: "30 días" }).click();
  await expect(grafica).toHaveAccessibleName(/^Curva de peso de 30 pesajes/);
  await expect(filas.getByRole("row")).toHaveCount(DIAS + 2);

  // Y lo que significa: kilos de grasa y de lo demás, con su cautela.
  await expect(
    page.getByText("Lo que has perdido es sobre todo grasa"),
  ).toBeVisible();
  await expect(page.getByText("Masa magra", { exact: true })).toBeVisible();
  await expect(page.getByText(/puede ser error de la báscula/)).toBeVisible();
});
