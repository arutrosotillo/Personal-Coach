import { expect, test } from "@playwright/test";

import { onboard } from "./helpers/onboard";
import { waitForToasts } from "./helpers/session-cleanup";

/**
 * Saltar un ejercicio por molestias, durante la sesión y también después, con
 * la sesión ya cerrada. En los dos casos la app tiene que saber que no te lo
 * has saltado porque sí.
 */

test("saltar por molestias durante la sesión, y marcar otro a posteriori", async ({
  page,
}) => {
  await onboard(page);
  await page.goto("/train");
  await page.getByRole("button", { name: "Empezar entrenamiento" }).click();
  await expect(page.getByText(/Ejercicio 1\//)).toBeVisible();

  // Primer ejercicio: duele el hombro. Se marca y se pasa solo al siguiente.
  await page.getByRole("button", { name: "Saltar por molestias" }).click();
  await page.getByRole("button", { name: "Hombro" }).click();
  await expect(page.getByText(/Ejercicio 2\//)).toBeVisible();

  // Se puede volver y deshacer.
  await page.getByRole("button", { name: "Anterior", exact: true }).click();
  await expect(page.getByText("Saltado por molestias · Hombro")).toBeVisible();
  await page.getByRole("button", { name: "Deshacer" }).click();
  await expect(
    page.getByRole("button", { name: "Completar" }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Saltar por molestias" }).click();
  await page.getByRole("button", { name: "Hombro" }).click();
  await expect(page.getByText(/Ejercicio 2\//)).toBeVisible();

  // Segundo: una serie, para que la sesión no quede vacía.
  await page
    .getByRole("textbox", { name: "Peso (kg)", exact: true })
    .first()
    .fill("20");
  await page.getByRole("button", { name: "Completar" }).first().click();

  const next = page.getByRole("button", { name: "Siguiente" });
  while (await next.isVisible()) await next.click();
  await waitForToasts(page);
  await page.getByRole("button", { name: "Finalizar" }).click();
  await page.getByRole("button", { name: /Guardar y finalizar/i }).click();
  await expect(page).toHaveURL(/\/train$/, { timeout: 30_000 });

  // En el historial se distingue de un día flojo, y se abre.
  await page.goto("/train/history");
  const fila = page.getByRole("listitem").filter({ hasText: "Molestias" });
  await fila.first().getByRole("link").click();
  await expect(page.getByText("Por molestias · Hombro")).toBeVisible();

  // Otro que quedó sin hacer: también era por molestias, se dice ahora.
  await page
    .getByRole("button", { name: /como saltado por molestias$/ })
    .last()
    .click();
  await page.getByRole("button", { name: "Rodilla" }).click();
  await expect(page.getByText("Por molestias · Rodilla")).toBeVisible();

  // Y la portada lo cuenta.
  await page.goto("/");
  await expect(page.getByText(/Saltado por molestias:/)).toContainText(
    "Hombro",
  );
});
