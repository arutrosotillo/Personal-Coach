import { dailyScaleReadings } from "@/core/body/withings";
import { DEFAULT_TIMEZONE } from "@/core/dates";
import { WithingsStatus } from "@/core/enums";
import { prisma } from "@/server/db";
import { fillMeasurementsFromScale } from "@/server/repositories/body-measurement.repo";
import {
  exchangeCode,
  fetchMeasures,
  getWithingsConfig,
  refreshTokens,
  WithingsApiError,
  type WithingsConfig,
  type WithingsTokens,
} from "@/server/withings/client";
import { decryptToken, encryptToken } from "@/server/withings/crypto";

/**
 * Peso y % graso desde la báscula Withings.
 *
 * NO hay webhook: la app vive detrás del SSO de Vercel y Withings no podría
 * llamarla. Se sincroniza al ABRIR la app, que es cuando el dato hace falta, y
 * el cursor `lastupdate` trae todo lo que se haya acumulado desde la última vez.
 *
 * La báscula cuenta desde que se conecta: los pesajes de antes (pruebas al
 * estrenarla, otra persona, vestido y cenado) no entran nunca, aunque Withings
 * los reenvíe por haberse modificado después.
 *
 * Rellena huecos y nada más: un peso escrito a mano nunca se pisa (ver
 * `fillMeasurementsFromScale`). Los motores no saben de dónde viene un pesaje.
 */

/** Withings pide no preguntar más de una vez cada 10 minutos por persona. */
const AUTO_INTERVAL_MS = 10 * 60 * 1000;
/** A mano se puede insistir, pero no en ráfaga. */
const MANUAL_INTERVAL_MS = 30 * 1000;
/** Se renueva un poco antes de caducar, para no llegar tarde. */
const EXPIRY_MARGIN_MS = 60 * 1000;

export type WithingsSyncStatus =
  /** Sincronizado (haya o no pesajes nuevos). */
  | "ok"
  /** Se acaba de mirar: no hace falta volver a preguntar. */
  | "recent"
  | "not_connected"
  /** La autorización ya no vale: hay que volver a conectar. */
  | "reauth"
  /** Fallo pasajero. No se pierde nada: la próxima vez trae lo pendiente. */
  | "error";

export interface WithingsSyncResult {
  status: WithingsSyncStatus;
  /** Días con algún dato nuevo. */
  importedDates: string[];
}

export interface WithingsConnectionView {
  /** Hay credenciales de la app en el servidor. */
  configured: boolean;
  connected: boolean;
  needsReauth: boolean;
  lastSyncAt: Date | null;
}

export async function getWithingsConnection(
  profileId: string,
): Promise<WithingsConnectionView> {
  const row = await prisma.withingsConnection.findUnique({
    where: { profileId },
    select: { status: true, lastSyncAt: true },
  });
  return {
    configured: getWithingsConfig() !== null,
    connected: row !== null,
    needsReauth: row?.status === WithingsStatus.enum.REAUTH_REQUIRED,
    lastSyncAt: row?.lastSyncAt ?? null,
  };
}

function tokenFields(tokens: WithingsTokens, now: Date) {
  return {
    accessTokenEnc: encryptToken(tokens.accessToken),
    refreshTokenEnc: encryptToken(tokens.refreshToken),
    accessTokenExpiresAt: new Date(
      now.getTime() + tokens.expiresInSeconds * 1000,
    ),
    status: WithingsStatus.enum.ACTIVE,
  };
}

/** Termina la conexión con el código que devuelve Withings. */
export async function connectWithings(
  profileId: string,
  code: string,
  redirectUri: string,
  now: Date = new Date(),
): Promise<void> {
  const config = getWithingsConfig();
  if (!config) throw new Error("Withings no está configurado.");
  const tokens = await exchangeCode(config, code, redirectUri);
  const previous = await prisma.withingsConnection.findUnique({
    where: { profileId },
    select: { withingsUserId: true },
  });
  const fields = {
    ...tokenFields(tokens, now),
    withingsUserId: tokens.userId,
    lastAttemptAt: null,
    // Reconectar la MISMA cuenta sigue donde estaba; otra empieza de cero.
    ...(previous?.withingsUserId === tokens.userId
      ? {}
      : { createdAt: now, lastUpdateCursor: null, lastSyncAt: null }),
  };
  await prisma.withingsConnection.upsert({
    where: { profileId },
    create: { profileId, ...fields },
    update: fields,
  });
}

/** Olvida los tokens. Las mediciones importadas se quedan: son tuyas. */
export async function disconnectWithings(profileId: string): Promise<void> {
  await prisma.withingsConnection.deleteMany({ where: { profileId } });
}

export async function syncWithings(
  profileId: string,
  options: { manual?: boolean } = {},
  now: Date = new Date(),
): Promise<WithingsSyncResult> {
  const none = (status: WithingsSyncStatus): WithingsSyncResult => ({
    status,
    importedDates: [],
  });
  const config = getWithingsConfig();
  if (!config) return none("not_connected");

  // El intento se RESERVA antes de llamar, en la misma consulta que lo
  // comprueba: dos pestañas a la vez renovarían el token las dos, y Withings
  // invalida el que se queda atrás.
  const interval = options.manual ? MANUAL_INTERVAL_MS : AUTO_INTERVAL_MS;
  const { count } = await prisma.withingsConnection.updateMany({
    where: {
      profileId,
      status: WithingsStatus.enum.ACTIVE,
      OR: [
        { lastAttemptAt: null },
        { lastAttemptAt: { lte: new Date(now.getTime() - interval) } },
      ],
    },
    data: { lastAttemptAt: now },
  });
  const row = await prisma.withingsConnection.findUnique({
    where: { profileId },
  });
  if (!row) return none("not_connected");
  if (row.status === WithingsStatus.enum.REAUTH_REQUIRED) return none("reauth");
  if (count === 0) return none("recent");

  try {
    let accessToken =
      row.accessTokenExpiresAt.getTime() - EXPIRY_MARGIN_MS > now.getTime()
        ? decryptToken(row.accessTokenEnc)
        : null;
    accessToken ??= await renew(config, row, now);

    const connectedAt = Math.floor(row.createdAt.getTime() / 1000);
    const since = row.lastUpdateCursor ?? connectedAt;
    let result: Awaited<ReturnType<typeof fetchMeasures>>;
    try {
      result = await fetchMeasures(accessToken, since);
    } catch (error) {
      // 401: el token de acceso ha dejado de valer antes de tiempo.
      if (!(error instanceof WithingsApiError) || error.status !== 401)
        throw error;
      result = await fetchMeasures(await renew(config, row, now), since);
    }

    const importedDates = await fillMeasurementsFromScale(
      profileId,
      dailyScaleReadings(
        result.groups.filter((g) => g.date >= connectedAt),
        DEFAULT_TIMEZONE,
      ),
    );
    // El cursor avanza DESPUÉS de guardar: si algo falla en medio, la próxima
    // vez se vuelve a traer lo mismo, que es inofensivo.
    await prisma.withingsConnection.updateMany({
      where: { id: row.id },
      data: {
        lastSyncAt: now,
        ...(result.updateTime !== null
          ? { lastUpdateCursor: result.updateTime }
          : {}),
      },
    });
    return { status: "ok", importedDates };
  } catch (error) {
    if (error instanceof ReauthRequiredError || isAuthFailure(error)) {
      await prisma.withingsConnection.updateMany({
        where: { id: row.id },
        data: { status: WithingsStatus.enum.REAUTH_REQUIRED },
      });
      return none("reauth");
    }
    console.error("syncWithings", error);
    return none("error");
  }
}

class ReauthRequiredError extends Error {}

function isAuthFailure(error: unknown): boolean {
  return error instanceof WithingsApiError && error.status === 401;
}

/** Renueva los tokens y GUARDA los nuevos antes de usarlos. */
async function renew(
  config: WithingsConfig,
  row: { id: string; refreshTokenEnc: string },
  now: Date,
): Promise<string> {
  const refreshToken = decryptToken(row.refreshTokenEnc);
  if (refreshToken === null) throw new ReauthRequiredError();
  let tokens: WithingsTokens;
  try {
    tokens = await refreshTokens(config, refreshToken);
  } catch (error) {
    // 342 = credenciales de la APP mal puestas: volver a conectar no lo arregla.
    if (
      error instanceof WithingsApiError &&
      !error.transient &&
      error.status !== 342
    ) {
      throw new ReauthRequiredError();
    }
    throw error;
  }
  await prisma.withingsConnection.updateMany({
    where: { id: row.id },
    data: tokenFields(tokens, now),
  });
  return tokens.accessToken;
}
