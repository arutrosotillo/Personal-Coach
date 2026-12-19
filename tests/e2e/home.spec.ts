import { expect, test } from "@playwright/test";

import { onboard } from "./helpers/onboard";

/** La portada única y lo que cuelga de ella. */

test("la portada enseña etapa, check-in, peso y fuerza, y lleva al detalle", async ({
  page,
}) => {
  await onboard(page);
  for (const nombre of [
    "Tu etapa",
    "Check-in de hoy",
    "Tendencia de peso",
    "Fuerza",
  ]) {
    await expect(page.getByRole("heading", { name: nombre })).toBeVisible();
  }

  // Tres destinos, ni Coach ni Progreso.
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(nav.getByRole("link")).toHaveText([
    "Hoy",
    "Entrenar",
    "Ajustes",
  ]);

  await page.getByRole("link", { name: "Tendencia de peso" }).click();
  await expect(page.getByRole("heading", { name: "Progreso" })).toBeVisible();
  await page
    .getByRole("main")
    .getByRole("link", { name: "Hoy", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Tu etapa" })).toBeVisible();
});

test("sin claves de Withings, Ajustes explica cómo conectarla", async ({
  page,
}) => {
  await page.goto("/settings");
  await expect(page.getByText("Báscula Withings")).toBeVisible();
  await expect(page.getByText(/\/api\/withings\/callback$/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Conectar Withings" }),
  ).toHaveCount(0);
});
