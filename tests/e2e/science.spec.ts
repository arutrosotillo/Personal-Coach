import { expect, test } from "@playwright/test";

/** Sección Ciencia (móvil). */

test("Ciencia: filosofía, etiquetas de evidencia y bibliografía verificada", async ({
  page,
}) => {
  await page.goto("/science");
  await expect(page.getByRole("heading", { name: "Ciencia" })).toBeVisible();

  // Las tres etiquetas de nivel de evidencia están explicadas.
  await expect(page.getByText("Evidencia fuerte").first()).toBeVisible();
  await expect(page.getByText("Evidencia razonable").first()).toBeVisible();
  await expect(page.getByText("Heurística del sistema").first()).toBeVisible();

  // Secciones de filosofía.
  await expect(
    page.getByRole("heading", { name: "Progressive overload" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "RIR y proximidad al fallo" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Volumen", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Fatiga y descarga" }),
  ).toBeVisible();

  // El ejemplo concreto de progresión aparece.
  await expect(page.getByText(/3×6–8 @1 RIR/).first()).toBeVisible();

  // Bibliografía: al menos una referencia con DOI y enlace clicable.
  await expect(
    page.getByRole("heading", { name: "Bibliografía" }),
  ).toBeVisible();
  await expect(
    page.getByText(/DOI 10\.1007\/s40279-022-01784-y/),
  ).toBeVisible();
  const link = page.getByRole("link", { name: /Abrir referencia/ }).first();
  await expect(link).toHaveAttribute("href", /^https:\/\/doi\.org\//);
  await expect(link).toHaveAttribute("rel", /noopener/);

  // Y el diccionario de reasonCodes del motor.
  await expect(page.getByText("RANGE_CLOSED").first()).toBeVisible();
});

test("Ciencia: se puede navegar en móvil sin scroll a ciegas", async ({
  page,
}) => {
  await page.goto("/science");

  // La página son ~11 pantallas de móvil. Las secciones tenían `id` pero no
  // había un solo enlace que llevara a ellas.
  const indice = page.getByRole("navigation", { name: "Secciones" });
  await expect(indice).toBeVisible();
  const chips = indice.getByRole("link");
  expect(await chips.count()).toBeGreaterThanOrEqual(7);

  // Regla propia del proyecto: cualquier objetivo táctil, ≥44 px.
  for (const chip of await chips.all()) {
    const box = await chip.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }

  // El chip lleva de verdad a la sección, sin salir de la página.
  await indice.getByRole("link", { name: "Bibliografía" }).click();
  await expect(page).toHaveURL(/#bibliografia$/);
  await expect(
    page.getByRole("heading", { name: "Bibliografía" }),
  ).toBeInViewport();

  // Ningún ítem de la nav inferior corresponde a /science: hace falta salida.
  await page.getByRole("link", { name: "Volver" }).click();
  await expect(page).toHaveURL(/\/settings$/);
});
