/**
 * Recuperarse sola de los errores que no son de la app sino del transporte.
 *
 * El caso que lo motiva, reproducido en WebKit contra un build de producción:
 * iOS suspende la PWA con una respuesta RSC a medio llegar (tocas una pestaña,
 * guardas el peso, terminas la sesión… y bloqueas el móvil). Al volver, el
 * socket ya está cerrado y React rechaza las filas que faltaban con
 * `Error: Connection closed.` EN EL RENDER. El `try/catch` de Next solo cubre el
 * `fetch`, así que ese error sube hasta el límite de error y, sin uno propio,
 * acaba en la pantalla por defecto de Next: "This page couldn't load".
 *
 * La página ya está en la URL de destino y lo único que falta son datos, así
 * que recargar la arregla. Lo hace la persona a mano desde que existe esa
 * pantalla; esto lo hace por ella.
 *
 * Por qué recargar entera y no `unstable_retry()`: los segmentos que ya están
 * en la caché del router conservan las filas rechazadas y vuelven a lanzar.
 */

/**
 * ¿Es un fallo de transporte o de versión, que una recarga arregla?
 *
 * Por el MENSAJE, no por la clase: las de red son `TypeError` genéricos y cada
 * motor redacta el suyo. Los textos son los de los navegadores reales, no una
 * aproximación:
 *
 *  · `Connection closed.` — React, al cortarse un stream RSC (el caso de arriba).
 *  · `Load failed` / `The network connection was lost.` — `fetch` en WebKit.
 *  · `Failed to fetch` — Chromium. `NetworkError when attempting…` — Firefox.
 *  · `ChunkLoadError` / `Failed to load chunk` — falta un trozo de JS (otra
 *    versión desplegada, o la red se fue al pedirlo).
 *  · `UnrecognizedActionError` — la página es de un despliegue anterior y sus
 *    server actions ya no existen. Recargar trae la versión nueva.
 *  · `An unexpected response was received from the server.` — una server
 *    action recibió algo que no es RSC: la página de error de un proxy, un
 *    502 mientras arranca la función…
 *
 * Un error con `digest` es una excepción del SERVIDOR: no se recarga a ciegas,
 * porque si es un fallo de verdad lo único que haría es repetirse.
 */
const TRANSIENT_MESSAGES = [
  "connection closed",
  "load failed",
  "network connection was lost",
  "failed to fetch",
  "networkerror when attempting to fetch",
  "failed to load chunk",
  "loading chunk",
  "an unexpected response was received from the server",
  "was not found on the server",
] as const;

const TRANSIENT_NAMES = new Set(["ChunkLoadError", "UnrecognizedActionError"]);

export function isTransientError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, message, digest } = error as {
    name?: unknown;
    message?: unknown;
    digest?: unknown;
  };
  if (typeof digest === "string" && digest !== "") return false;
  if (typeof name === "string" && TRANSIENT_NAMES.has(name)) return true;
  if (typeof message !== "string") return false;
  const text = message.toLowerCase();
  return TRANSIENT_MESSAGES.some((m) => text.includes(m));
}

/**
 * Cuántas recargas automáticas se permiten, y en qué ventana. Si la recarga no
 * arregla el error, la siguiente tampoco lo hará: a partir de aquí se le
 * enseña a la persona la pantalla con los botones.
 */
export const AUTO_RELOAD = {
  MAX: 2,
  WINDOW_MS: 60_000,
  STORAGE_KEY: "pc:auto-reload:v1",
} as const;

/** Lo mínimo de `Storage` que hace falta, para poder probarlo sin navegador. */
export interface ReloadLedger {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * ¿Queda presupuesto para recargar sola? Si lo hay, lo GASTA (apunta esta
 * recarga) y devuelve `true`.
 *
 * El registro vive en `sessionStorage` porque tiene que sobrevivir justo a la
 * recarga que intenta contar. Sin almacenamiento —privado, bloqueado, o el
 * acceso lanza— no hay forma de saber si ya se recargó, y la única respuesta
 * segura es NO recargar: un bucle de recargas es peor que la pantalla de error.
 */
export function claimAutoReload(
  ledger: ReloadLedger | null,
  now: number,
): boolean {
  if (!ledger) return false;
  try {
    const parsed = parseLedger(ledger.getItem(AUTO_RELOAD.STORAGE_KEY));
    const recent = parsed.filter(
      (t): t is number =>
        typeof t === "number" && t <= now && now - t < AUTO_RELOAD.WINDOW_MS,
    );
    if (recent.length >= AUTO_RELOAD.MAX) return false;
    ledger.setItem(AUTO_RELOAD.STORAGE_KEY, JSON.stringify([...recent, now]));
    return true;
  } catch {
    return false;
  }
}

/** Un registro ilegible cuenta como vacío y se sobrescribe al apuntar. */
function parseLedger(raw: string | null): unknown[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
