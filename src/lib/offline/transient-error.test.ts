import { describe, expect, it } from "vitest";

import {
  AUTO_RELOAD,
  claimAutoReload,
  isTransientError,
  type ReloadLedger,
} from "./transient-error";

function ledger(
  initial?: string,
): ReloadLedger & { data: Map<string, string> } {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(AUTO_RELOAD.STORAGE_KEY, initial);
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

describe("isTransientError", () => {
  it("el stream RSC cortado al suspender la app es transitorio", () => {
    // El error exacto reproducido en WebKit al cortar una navegación a mitad.
    expect(isTransientError(new Error("Connection closed."))).toBe(true);
  });

  it.each([
    ["WebKit", new TypeError("Load failed")],
    ["WebKit, socket caído", new TypeError("The network connection was lost.")],
    ["Chromium", new TypeError("Failed to fetch")],
    [
      "Firefox",
      new TypeError("NetworkError when attempting to fetch resource."),
    ],
  ])("un fetch caído en %s es transitorio", (_motor, error) => {
    expect(isTransientError(error)).toBe(true);
  });

  it("una versión vieja de la app (chunk o server action que ya no existen) es transitoria", () => {
    const chunk = Object.assign(new Error("Failed to load chunk /x.js"), {
      name: "ChunkLoadError",
    });
    const accion = Object.assign(
      new Error('Server Action "abc" was not found on the server.'),
      { name: "UnrecognizedActionError" },
    );
    expect(isTransientError(chunk)).toBe(true);
    expect(isTransientError(accion)).toBe(true);
    expect(
      isTransientError(
        new Error("An unexpected response was received from the server."),
      ),
    ).toBe(true);
  });

  it("un error del servidor (con digest) NO: recargar solo lo repetiría", () => {
    const servidor = Object.assign(new Error("Connection closed."), {
      digest: "123456",
    });
    expect(isTransientError(servidor)).toBe(false);
  });

  it("un fallo de la propia app NO es transitorio", () => {
    expect(
      isTransientError(new TypeError("Cannot read properties of undefined")),
    ).toBe(false);
    expect(isTransientError(null)).toBe(false);
    expect(isTransientError("Connection closed.")).toBe(false);
  });
});

describe("claimAutoReload", () => {
  it("permite recargar sola y apunta la recarga", () => {
    const l = ledger();
    expect(claimAutoReload(l, 1_000_000)).toBe(true);
    expect(JSON.parse(l.data.get(AUTO_RELOAD.STORAGE_KEY)!)).toEqual([
      1_000_000,
    ]);
  });

  it(`como mucho ${AUTO_RELOAD.MAX} veces por ventana: si no lo arregla, no hay bucle`, () => {
    const l = ledger();
    const t0 = 1_000_000;
    expect(claimAutoReload(l, t0)).toBe(true);
    expect(claimAutoReload(l, t0 + 5_000)).toBe(true);
    expect(claimAutoReload(l, t0 + 10_000)).toBe(false);
    // Pasada la ventana, vuelve a haber presupuesto: es otro corte, otro día.
    expect(claimAutoReload(l, t0 + 5_000 + AUTO_RELOAD.WINDOW_MS)).toBe(true);
  });

  it("sin almacenamiento, o si lanza, NO recarga: no se podría contar", () => {
    expect(claimAutoReload(null, 1)).toBe(false);
    const roto: ReloadLedger = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => undefined,
    };
    expect(claimAutoReload(roto, 1)).toBe(false);
  });

  it("un registro corrupto se trata como vacío", () => {
    const corrupto = ledger("{no es json");
    expect(claimAutoReload(corrupto, 5)).toBe(true);
    expect(JSON.parse(corrupto.data.get(AUTO_RELOAD.STORAGE_KEY)!)).toEqual([
      5,
    ]);
    expect(claimAutoReload(ledger('"texto"'), 5)).toBe(true);
    expect(claimAutoReload(ledger('[null, "x"]'), 5)).toBe(true);
  });
});
