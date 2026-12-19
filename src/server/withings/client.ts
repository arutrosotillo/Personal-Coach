import { z } from "zod";

import {
  WITHINGS_MEASURE,
  type WithingsMeasureGroup,
} from "@/core/body/withings";

/**
 * Cliente de la API pública de Withings (solo servidor).
 * Referencia: https://developer.withings.com/api-reference
 *
 * Withings responde HTTP 200 también a los errores: el resultado de verdad está
 * en `status` (0 = bien).
 */

const AUTHORIZE_URL = "https://account.withings.com/oauth2_user/authorize2";
const TOKEN_URL = "https://wbsapi.withings.net/v2/oauth2";
const MEASURE_URL = "https://wbsapi.withings.net/measure";
const TIMEOUT_MS = 10_000;
/** Tope de páginas: meses de pesajes caben de sobra en unas pocas. */
const MAX_PAGES = 20;

export interface WithingsConfig {
  clientId: string;
  clientSecret: string;
}

/** `null` si la app no tiene credenciales: la función se queda apagada. */
export function getWithingsConfig(): WithingsConfig | null {
  const clientId = process.env.WITHINGS_CLIENT_ID?.trim();
  const clientSecret = process.env.WITHINGS_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/**
 * Dirección a la que vuelve Withings. Tiene que coincidir letra por letra con
 * la registrada en su panel, así que se puede fijar a mano si la app se abre
 * por más de un dominio.
 */
export function withingsRedirectUri(origin: string): string {
  return (
    process.env.WITHINGS_REDIRECT_URI?.trim() ||
    `${origin}/api/withings/callback`
  );
}

/** Error de Withings con su `status`, para decidir si reintentar sirve de algo. */
export class WithingsApiError extends Error {
  constructor(
    readonly status: number,
    operation: string,
  ) {
    // Solo el código: el texto de Withings puede repetir parámetros enviados.
    super(`Withings ${operation}: status ${status}`);
    this.name = "WithingsApiError";
  }

  /** Límite de peticiones, tiempos de espera y fallos suyos: pasan solos. */
  get transient(): boolean {
    return [522, 601, 2554, 2555].includes(this.status);
  }
}

export function buildAuthorizeUrl(
  config: WithingsConfig,
  redirectUri: string,
  state: string,
): string {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    scope: "user.metrics",
    redirect_uri: redirectUri,
    state,
  }).toString();
  return url.toString();
}

async function call<T>(
  operation: string,
  url: string,
  params: Record<string, string>,
  body: z.ZodType<T>,
  accessToken?: string,
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Withings ${operation}: HTTP error`);
  const json = z
    .object({ status: z.number(), body: z.unknown() })
    .parse(await response.json());
  if (json.status !== 0) throw new WithingsApiError(json.status, operation);
  return body.parse(json.body);
}

const tokenBody = z.object({
  userid: z.union([z.string(), z.number()]).transform(String),
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number(),
});

export interface WithingsTokens {
  userId: string;
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

async function requestToken(
  config: WithingsConfig,
  params: Record<string, string>,
): Promise<WithingsTokens> {
  const t = await call(
    "requesttoken",
    TOKEN_URL,
    {
      action: "requesttoken",
      client_id: config.clientId,
      client_secret: config.clientSecret,
      ...params,
    },
    tokenBody,
  );
  return {
    userId: t.userid,
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    expiresInSeconds: t.expires_in,
  };
}

/** Canjea el código de autorización. Caduca a los 30 segundos. */
export function exchangeCode(
  config: WithingsConfig,
  code: string,
  redirectUri: string,
): Promise<WithingsTokens> {
  return requestToken(config, {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
  });
}

export function refreshTokens(
  config: WithingsConfig,
  refreshToken: string,
): Promise<WithingsTokens> {
  return requestToken(config, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

const measureBody = z.object({
  updatetime: z.number().optional(),
  measuregrps: z
    .array(
      z.object({
        date: z.number(),
        attrib: z.number(),
        category: z.number(),
        measures: z.array(
          z.object({ value: z.number(), type: z.number(), unit: z.number() }),
        ),
      }),
    )
    // Una cuenta sin pesajes puede no traer ni la lista.
    .default([]),
  more: z.union([z.number(), z.boolean()]).optional(),
  offset: z.number().optional(),
});

/** Todo el peso y % graso modificado desde `sinceUnix`. */
export async function fetchMeasures(
  accessToken: string,
  sinceUnix: number,
): Promise<{ groups: WithingsMeasureGroup[]; updateTime: number | null }> {
  const groups: WithingsMeasureGroup[] = [];
  let offset = 0;
  let updateTime: number | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await call(
      "getmeas",
      MEASURE_URL,
      {
        action: "getmeas",
        meastypes: Object.values(WITHINGS_MEASURE).join(","),
        category: "1",
        lastupdate: String(sinceUnix),
        ...(offset > 0 ? { offset: String(offset) } : {}),
      },
      measureBody,
      accessToken,
    );
    groups.push(...body.measuregrps);
    updateTime = body.updatetime ?? updateTime;
    if (!body.more || !body.offset) return { groups, updateTime };
    offset = body.offset;
  }
  // Queda más de lo que se ha leído: sin cursor, la próxima vez se relee todo en
  // vez de saltarse lo que falta.
  return { groups, updateTime: null };
}
