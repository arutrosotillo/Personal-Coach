import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

/**
 * Cifrado de los tokens de Withings y firma del `state` de OAuth.
 *
 * Las dos claves se derivan de `AUTH_SECRET` con etiquetas distintas, así que
 * no hay un secreto más que configurar ni se reutiliza la clave de las cookies.
 * Rotar `AUTH_SECRET` deja los tokens ilegibles: se pide volver a conectar.
 */

function key(purpose: string): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_SECRET no está definida o es demasiado corta.");
  }
  return Buffer.from(hkdfSync("sha256", secret, "", `withings:${purpose}`, 32));
}

export function encryptToken(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key("tokens"), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** `null` si no se puede descifrar (manipulado, o `AUTH_SECRET` rotada). */
export function decryptToken(encrypted: string): string | null {
  try {
    const raw = Buffer.from(encrypted, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key("tokens"),
      raw.subarray(0, 12),
      { authTagLength: 16 },
    );
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([
      decipher.update(raw.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

/** Tiempo de sobra para iniciar sesión en Withings y aceptar. */
const STATE_TTL_MS = 15 * 60 * 1000;

function signState(payload: string): Buffer {
  return createHmac("sha256", key("state")).update(payload).digest();
}

/**
 * `state` de OAuth ligado a QUIEN empezó la conexión. Es lo que impide que un
 * enlace preparado por otra persona conecte SU báscula a tu perfil.
 */
export function createOAuthState(userId: string, now: Date): string {
  const payload = Buffer.from(
    JSON.stringify({ userId, exp: now.getTime() + STATE_TTL_MS }),
  ).toString("base64url");
  return `${payload}.${signState(payload).toString("base64url")}`;
}

export function isValidOAuthState(
  state: string | null,
  userId: string,
  now: Date,
): boolean {
  const [payload, signature] = (state ?? "").split(".");
  if (!payload || !signature) return false;
  const given = Buffer.from(signature, "base64url");
  const expected = signState(payload);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return false;
  }
  const data = JSON.parse(
    Buffer.from(payload, "base64url").toString("utf8"),
  ) as { userId: string; exp: number };
  return data.userId === userId && data.exp > now.getTime();
}
