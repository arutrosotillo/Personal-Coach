import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { onboardingSchema } from "@/core/schemas/onboarding";

import { createTestDatabase } from "./helpers/test-db";
import { createTestUser } from "./helpers/users";

/**
 * `20261112120000_exercise_notes_only_where_written`: limpia las copias que dejó
 * el relleno de `20260904120000_variant_scoped_notes_and_stability`.
 *
 * Aquel relleno copió cada nota a TODAS las variantes de su ejercicio, así que
 * "Con bloque azul en la espalda", escrita en el press inclinado en máquina,
 * salía en el multipower. Esta migración deja cada nota solo en la variante
 * donde se escribió (la que se usaba en la sesión en curso) y respeta las
 * copias que la persona ya había editado a mano.
 *
 * Se ejecuta el SQL real de la migración sobre datos montados a mano: la base
 * de test nace vacía y migrada, así que sin esto la migración no tocaría nada.
 * Los tiempos se fijan RELATIVOS al final de la migración del relleno, que es
 * la marca con la que la limpieza distingue una copia de una edición.
 */

const testDb = await createTestDatabase();
process.env.DATABASE_URL = testDb.url;

const { prisma } = await import("@/server/db");
const { runSeed } = await import("../../prisma/seed/run-seed");
const { completeOnboarding } =
  await import("@/server/services/onboarding.service");

const LIMPIEZA = readFileSync(
  join(
    process.cwd(),
    "prisma/migrations/20261112120000_exercise_notes_only_where_written/migration.sql",
  ),
  "utf8",
);

/** Final de la migración del relleno, en UTC como las columnas de Prisma. */
const CORTE = `(SELECT (finished_at AT TIME ZONE 'UTC')::timestamp(3)
  FROM _prisma_migrations
  WHERE migration_name = '20260904120000_variant_scoped_notes_and_stability')`;

const BASE = {
  sex: "MALE",
  birthDate: "1992-03-10",
  heightCm: 178,
  weightKg: 84,
  trainingYears: 3,
  daysPerWeek: 3,
  minutesPerSession: 75,
  equipment: ["BARBELL", "DUMBBELL", "MACHINE", "CABLE", "BODYWEIGHT"],
  strategy: "LEAN_GAIN",
  dailySteps: 8000,
  workActivity: "SEDENTARY",
  balancedProgram: true,
  priorityMuscles: [],
} as const;

async function onboard(username: string): Promise<string> {
  const userId = await createTestUser(prisma, username);
  const result = await completeOnboarding(
    userId,
    onboardingSchema.parse(BASE),
    new Date("2026-07-14T10:00:00Z"),
  );
  return result.profileId;
}

async function variantes(ejercicio: string): Promise<Record<string, string>> {
  const ex = await prisma.exercise.findFirstOrThrow({
    where: { name: ejercicio, profileId: null },
    include: { variants: true },
  });
  return Object.fromEntries(ex.variants.map((v) => [v.name, v.id]));
}

/**
 * Las copias de UNA nota del relleno: mismo texto y mismas marcas de tiempo
 * (las de la nota original, tres días antes del relleno).
 */
async function copiasDelRelleno(
  profileId: string,
  variantIds: string[],
  text: string,
  creadaHace: string,
): Promise<void> {
  for (const exerciseVariantId of variantIds) {
    await prisma.exerciseNote.create({
      data: { profileId, exerciseVariantId, text },
    });
  }
  await prisma.$executeRawUnsafe(
    `UPDATE "ExerciseNote"
        SET "createdAt" = ${CORTE} - interval '${creadaHace}',
            "updatedAt" = ${CORTE} - interval '${creadaHace}'
      WHERE "profileId" = $1 AND "exerciseVariantId" = ANY($2::text[])`,
    profileId,
    variantIds,
  );
}

/** Una sesión que EMPEZÓ `empezoHace` antes del relleno, con estas variantes. */
async function sesion(
  profileId: string,
  variantIds: string[],
  empezoHace: string,
): Promise<void> {
  const meso = await prisma.mesocycle.findFirstOrThrow({
    where: { program: { profileId } },
  });
  const ws = await prisma.workoutSession.create({
    data: {
      mesocycleId: meso.id,
      weekNumber: 1,
      status: "COMPLETED",
      localDate: "2026-08-31",
      exercises: {
        create: variantIds.map((exerciseVariantId, i) => ({
          exerciseVariantId,
          ordinal: i + 1,
          plannedSets: 3,
          repRangeMin: 8,
          repRangeMax: 12,
          targetRir: 2,
          restSeconds: 120,
        })),
      },
    },
  });
  await prisma.$executeRawUnsafe(
    `UPDATE "WorkoutSession"
        SET "startedAt" = ${CORTE} - interval '${empezoHace}'
      WHERE id = $1`,
    ws.id,
  );
}

async function notas(profileId: string, variantIds: string[]) {
  const rows = await prisma.exerciseNote.findMany({
    where: { profileId, exerciseVariantId: { in: variantIds } },
    select: { exerciseVariantId: true, text: true },
  });
  return Object.fromEntries(rows.map((r) => [r.exerciseVariantId, r.text]));
}

let inclinado: Record<string, string>;
let militar: Record<string, string>;
let ana: string;
let bruno: string;

beforeAll(async () => {
  await runSeed(prisma);
  inclinado = await variantes("Press inclinado");
  militar = await variantes("Press militar");
  ana = await onboard("ana");
  bruno = await onboard("bruno");

  // ANA — el caso real de producción. Escribió la nota en mitad de una sesión
  // con la máquina; el relleno la copió a barra, mancuernas y multipower, y
  // después ella reescribió a mano la del multipower con su propio montaje.
  const cuatro = [
    inclinado["Barra"]!,
    inclinado["Mancuernas"]!,
    inclinado["Multipower"]!,
    inclinado["Máquina"]!,
  ];
  await sesion(ana, [inclinado["Máquina"]!], "3 days 30 minutes");
  await copiasDelRelleno(
    ana,
    cuatro,
    "Con bloque azul en la espalda",
    "3 days",
  );
  await prisma.$executeRawUnsafe(
    `UPDATE "ExerciseNote"
        SET text = 'Inclinación del banco: 4 agujeros bajo el azul',
            "updatedAt" = ${CORTE} + interval '60 days'
      WHERE "profileId" = $1 AND "exerciseVariantId" = $2`,
    ana,
    inclinado["Multipower"]!,
  );

  // ANA — una nota escrita desde la biblioteca de un ejercicio que nunca había
  // entrenado: no hay forma de saber en qué variante estaba pensando.
  await copiasDelRelleno(
    ana,
    [militar["Barra"]!, militar["Máquina"]!],
    "Agarre un dedo más abierto",
    "5 days",
  );

  // BRUNO — el mismo ejercicio que Ana, pero él lo hacía con mancuernas. El
  // origen es de cada persona, no del ejercicio.
  await sesion(bruno, [inclinado["Mancuernas"]!], "10 days 20 minutes");
  await copiasDelRelleno(
    bruno,
    [inclinado["Mancuernas"]!, inclinado["Máquina"]!],
    "Codos a 45 grados",
    "10 days",
  );

  // BRUNO — la sesión tenía DOS variantes del press militar: ambiguo.
  await sesion(
    bruno,
    [militar["Barra"]!, militar["Máquina"]!],
    "4 days 10 minutes",
  );
  await copiasDelRelleno(
    bruno,
    [militar["Barra"]!, militar["Máquina"]!],
    "Glúteo apretado",
    "4 days",
  );

  await prisma.$executeRawUnsafe(LIMPIEZA);
});

afterAll(async () => {
  await prisma.$disconnect();
  testDb.cleanup();
});

describe("migración · las notas se quedan donde se escribieron", () => {
  it("borra las copias del relleno en las variantes donde NO se escribió la nota", async () => {
    const quedan = await notas(ana, Object.values(inclinado));
    expect(quedan[inclinado["Máquina"]!]).toBe("Con bloque azul en la espalda");
    expect(quedan[inclinado["Barra"]!]).toBeUndefined();
    expect(quedan[inclinado["Mancuernas"]!]).toBeUndefined();
  });

  it("respeta la copia que la persona editó después: ya es SU nota de esa variante", async () => {
    const quedan = await notas(ana, Object.values(inclinado));
    expect(quedan[inclinado["Multipower"]!]).toBe(
      "Inclinación del banco: 4 agujeros bajo el azul",
    );
    expect(Object.keys(quedan)).toHaveLength(2);
  });

  it("el origen se decide por persona: el mismo ejercicio deja a cada uno su variante", async () => {
    const quedan = await notas(bruno, Object.values(inclinado));
    expect(quedan).toEqual({
      [inclinado["Mancuernas"]!]: "Codos a 45 grados",
    });
  });

  it("sin forma de saber el origen no borra nada", async () => {
    // Nunca había entrenado ese ejercicio.
    expect(Object.keys(await notas(ana, Object.values(militar)))).toHaveLength(
      2,
    );
    // La sesión tenía dos variantes del mismo ejercicio.
    expect(
      Object.keys(await notas(bruno, Object.values(militar))),
    ).toHaveLength(2);
  });

  it("es idempotente: ejecutarla otra vez no cambia nada", async () => {
    const antes = await prisma.exerciseNote.count();
    await prisma.$executeRawUnsafe(LIMPIEZA);
    expect(await prisma.exerciseNote.count()).toBe(antes);
  });
});
