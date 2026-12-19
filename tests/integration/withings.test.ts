import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { onboardingSchema } from "@/core/schemas/onboarding";

import { createTestDatabase } from "./helpers/test-db";
import { createTestUser } from "./helpers/users";

/**
 * Sincronización con Withings contra la base de verdad y una API de mentira.
 * Nunca sale una petición real: `fetch` está sustituido entero.
 */

const testDb = await createTestDatabase();
process.env.DATABASE_URL = testDb.url;
process.env.AUTH_SECRET = "secreto-de-pruebas-de-mas-de-32-caracteres";
process.env.WITHINGS_CLIENT_ID = "id-de-prueba";
process.env.WITHINGS_CLIENT_SECRET = "secreto-de-prueba";

const { prisma } = await import("@/server/db");
const { runSeed } = await import("../../prisma/seed/run-seed");
const { completeOnboarding } =
  await import("@/server/services/onboarding.service");
const { saveWeight } = await import("@/server/services/body.service");
const withings = await import("@/server/services/withings.service");
const crypto = await import("@/server/withings/crypto");

const AHORA = new Date("2026-12-19T08:00:00Z");
const HOY = "2026-12-19";
const min = (n: number) => new Date(AHORA.getTime() + n * 60_000);

let profileId: string;
let otroId: string;

/** Respuestas por `action`, y registro de lo que se pidió. */
let pedidos: URLSearchParams[] = [];
let medidas: () => unknown;
let token: (p: URLSearchParams) => unknown;

const ok = (body: unknown) => ({ status: 0, body });
const tokens = (n: number) =>
  ok({
    userid: "w1",
    access_token: `acceso-${n}`,
    refresh_token: `renovacion-${n}`,
    expires_in: 10_800,
  });
const grupo = (iso: string, gramos: number, grasa?: number) => ({
  grpid: 1,
  date: Date.parse(iso) / 1000,
  attrib: 0,
  category: 1,
  measures: [
    { type: 1, value: gramos, unit: -3 },
    ...(grasa === undefined ? [] : [{ type: 6, value: grasa * 10, unit: -1 }]),
  ],
});

beforeAll(async () => {
  await runSeed(prisma);
  const data = onboardingSchema.parse({
    sex: "MALE",
    birthDate: "1992-03-10",
    heightCm: 178,
    weightKg: 84,
    trainingYears: 3,
    daysPerWeek: 4,
    minutesPerSession: 75,
    equipment: ["BARBELL", "DUMBBELL", "MACHINE", "CABLE", "BODYWEIGHT"],
    strategy: "MAINTENANCE",
    dailySteps: 8000,
    workActivity: "SEDENTARY",
    balancedProgram: true,
    priorityMuscles: [],
  });
  const alta = new Date("2026-11-01T10:00:00Z");
  profileId = (
    await completeOnboarding(await createTestUser(prisma, "uno"), data, alta)
  ).profileId;
  otroId = (
    await completeOnboarding(await createTestUser(prisma, "dos"), data, alta)
  ).profileId;
});

beforeEach(async () => {
  pedidos = [];
  token = () => tokens(1);
  medidas = () => ok({ updatetime: 1000, measuregrps: [] });
  await prisma.withingsConnection.deleteMany({});
  await prisma.bodyMeasurement.deleteMany({ where: { profileId } });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const p = init.body as URLSearchParams;
    pedidos.push(p);
    return Response.json(p.get("action") === "getmeas" ? medidas() : token(p));
  });
});

afterEach(() => vi.unstubAllGlobals());

afterAll(async () => {
  await prisma.$disconnect();
  testDb.cleanup();
});

const fila = () =>
  prisma.bodyMeasurement.findUnique({
    where: { profileId_localDate: { profileId, localDate: HOY } },
  });
const conexion = () =>
  prisma.withingsConnection.findUniqueOrThrow({ where: { profileId } });
/** Se conecta a las 06:30 UTC, antes de los pesajes de los tests. */
const conectar = () =>
  withings.connectWithings(profileId, "codigo", "https://app/cb", min(-90));

describe("sincronización", () => {
  it("una cuenta nueva sin pesajes sincroniza sin error y sin crear nada", async () => {
    await conectar();
    const r = await withings.syncWithings(profileId, {}, AHORA);
    expect(r).toEqual({ status: "ok", importedDates: [] });
    expect(await fila()).toBeNull();
    expect((await conexion()).lastUpdateCursor).toBe(1000);
  });

  it("el primer pesaje entra solo, con peso y % graso marcado como báscula", async () => {
    await conectar();
    medidas = () =>
      ok({
        updatetime: 2000,
        measuregrps: [grupo("2026-12-19T06:40:00Z", 81_430, 17.4)],
      });
    const r = await withings.syncWithings(profileId, {}, AHORA);
    expect(r.importedDates).toEqual([HOY]);
    expect(await fila()).toMatchObject({
      weightKg: 81.4,
      bodyFatPct: 17.4,
      bodyFatReliability: "SMART_SCALE",
    });
    // La siguiente vez solo pide lo nuevo, y repetir lo mismo no cambia nada.
    const otra = await withings.syncWithings(profileId, {}, min(11));
    expect(pedidos.at(-1)?.get("lastupdate")).toBe("2000");
    expect(otra).toEqual({ status: "ok", importedDates: [] });
  });

  it("ignora para siempre lo pesado antes de conectar, y coge lo siguiente", async () => {
    await conectar();
    const desde = String(Date.parse("2026-12-19T06:30:00Z") / 1000);
    const viejo = grupo("2026-12-19T06:29:00Z", 90_000, 30);
    medidas = () => ok({ updatetime: 2000, measuregrps: [viejo] });
    const primera = await withings.syncWithings(profileId, {}, AHORA);
    expect(pedidos.at(-1)?.get("lastupdate")).toBe(desde);
    expect(primera).toEqual({ status: "ok", importedDates: [] });
    expect(await fila()).toBeNull();

    // Aunque vuelva a llegar el mismo día junto a uno bueno, gana el bueno.
    medidas = () =>
      ok({
        updatetime: 3000,
        measuregrps: [viejo, grupo("2026-12-19T08:05:00Z", 81_000, 17)],
      });
    const segunda = await withings.syncWithings(profileId, {}, min(11));
    expect(segunda.importedDates).toEqual([HOY]);
    expect(await fila()).toMatchObject({ weightKg: 81, bodyFatPct: 17 });
  });

  it("un peso escrito a mano no se pisa, pero el hueco del % graso sí se rellena", async () => {
    await saveWeight(profileId, { localDate: HOY, weightKg: 80 }, AHORA);
    await conectar();
    medidas = () =>
      ok({ measuregrps: [grupo("2026-12-19T06:40:00Z", 83_000, 18)] });
    await withings.syncWithings(profileId, {}, AHORA);
    expect(await fila()).toMatchObject({ weightKg: 80, bodyFatPct: 18 });
  });

  it("no pregunta dos veces seguidas, y dos a la vez son una", async () => {
    await conectar();
    const r = await Promise.all([
      withings.syncWithings(profileId, {}, AHORA),
      withings.syncWithings(profileId, {}, AHORA),
    ]);
    expect(r.map((x) => x.status).sort()).toEqual(["ok", "recent"]);
    expect(pedidos.filter((p) => p.get("action") === "getmeas")).toHaveLength(
      1,
    );
    // A mano se puede insistir antes de los 10 minutos.
    const manual = await withings.syncWithings(
      profileId,
      { manual: true },
      min(1),
    );
    expect(manual.status).toBe("ok");
  });

  it("renueva el token caducado y guarda el nuevo", async () => {
    await conectar();
    token = (p) =>
      p.get("refresh_token") === "renovacion-1"
        ? tokens(2)
        : { status: 503, body: {} };
    const r = await withings.syncWithings(profileId, {}, min(200));
    expect(r.status).toBe("ok");
    const c = await conexion();
    expect(crypto.decryptToken(c.refreshTokenEnc)).toBe("renovacion-2");
    expect(c.refreshTokenEnc).not.toContain("renovacion");
  });

  it("si retiras el permiso pide reconectar, y reconectar lo arregla", async () => {
    await conectar();
    token = () => ({ status: 503, body: {} });
    expect((await withings.syncWithings(profileId, {}, min(200))).status).toBe(
      "reauth",
    );
    expect((await withings.getWithingsConnection(profileId)).needsReauth).toBe(
      true,
    );
    token = () => tokens(3);
    await withings.connectWithings(
      profileId,
      "otro",
      "https://app/cb",
      min(201),
    );
    expect((await withings.syncWithings(profileId, {}, min(202))).status).toBe(
      "ok",
    );
  });

  it("un fallo pasajero no pierde la conexión ni avanza el cursor", async () => {
    await conectar();
    medidas = () => ({ status: 601, body: {} });
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    expect((await withings.syncWithings(profileId, {}, AHORA)).status).toBe(
      "error",
    );
    const c = await conexion();
    expect(c.status).toBe("ACTIVE");
    expect(c.lastUpdateCursor).toBeNull();
  });

  it("es de un perfil: ni sincroniza ni desconecta el de otro", async () => {
    await conectar();
    expect((await withings.syncWithings(otroId, {}, AHORA)).status).toBe(
      "not_connected",
    );
    await withings.disconnectWithings(otroId);
    expect((await conexion()).withingsUserId).toBe("w1");
  });
});

describe("state de OAuth", () => {
  it("solo vale para quien empezó la conexión, sin manipular y a tiempo", () => {
    const s = crypto.createOAuthState("u1", AHORA);
    expect(crypto.isValidOAuthState(s, "u1", min(5))).toBe(true);
    expect(crypto.isValidOAuthState(s, "u2", min(5))).toBe(false);
    expect(crypto.isValidOAuthState(s, "u1", min(20))).toBe(false);
    expect(crypto.isValidOAuthState(`${s}x`, "u1", min(5))).toBe(false);
    expect(crypto.isValidOAuthState(null, "u1", min(5))).toBe(false);
  });
});
