import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { OnboardingData } from "@/core/schemas/onboarding";
import { onboardingSchema } from "@/core/schemas/onboarding";

import { createTestDatabase } from "./helpers/test-db";
import { createTestUser } from "./helpers/users";

/**
 * Ejercicios saltados por molestias, de extremo a extremo: que no se lean como
 * abandono, que al volver no se suba la carga y que nadie pueda marcar la
 * sesión de otro.
 */

const testDb = await createTestDatabase();
process.env.DATABASE_URL = testDb.url;

const { prisma } = await import("@/server/db");
const { runSeed } = await import("../../prisma/seed/run-seed");
const { completeOnboarding } =
  await import("@/server/services/onboarding.service");
const service = await import("@/server/services/workout-session.service");
const repo = await import("@/server/repositories/workout.repo");
const { getTrainingContext } =
  await import("@/server/repositories/training-context.repo");
const { buildSuggestions } =
  await import("@/server/services/progression.service");

const ONBOARDING: OnboardingData = onboardingSchema.parse({
  sex: "MALE",
  birthDate: "1992-03-10",
  heightCm: 178,
  weightKg: 84,
  trainingYears: 3,
  daysPerWeek: 4,
  minutesPerSession: 75,
  equipment: ["BARBELL", "DUMBBELL", "MACHINE", "CABLE", "BODYWEIGHT"],
  strategy: "LEAN_GAIN",
  dailySteps: 8000,
  workActivity: "SEDENTARY",
  balancedProgram: true,
  priorityMuscles: [],
});

let profileId: string;
let ajenoId: string;
let templateId: string;

beforeAll(async () => {
  await runSeed(prisma);
  const now = new Date("2026-07-01T10:00:00Z");
  const r = await completeOnboarding(
    await createTestUser(prisma, "owner"),
    ONBOARDING,
    now,
  );
  profileId = r.profileId;
  ajenoId = (
    await completeOnboarding(
      await createTestUser(prisma, "otro"),
      ONBOARDING,
      now,
    )
  ).profileId;
  templateId = (
    await prisma.workoutTemplate.findFirstOrThrow({
      where: { mesocycle: { programId: r.programId } },
      orderBy: { ordinal: "asc" },
    })
  ).id;
});

beforeEach(async () => {
  await prisma.workoutSession.deleteMany({});
});

afterAll(async () => {
  await prisma.$disconnect();
  testDb.cleanup();
});

/**
 * Sesión completa a la carga y reps del tope del rango, salvo el primer
 * ejercicio, del que solo se hacen `primero` series.
 */
async function entrenar(dia: string, primero?: number, dolor = false) {
  const now = new Date(`${dia}T10:00:00Z`);
  const { sessionId } = await service.startOrResumeSession(
    profileId,
    templateId,
    now,
  );
  const exercises = await prisma.workoutExercise.findMany({
    where: { sessionId },
    orderBy: { ordinal: "asc" },
  });
  for (const [i, ex] of exercises.entries()) {
    const series = i === 0 ? (primero ?? ex.plannedSets) : ex.plannedSets;
    for (let n = 1; n <= series; n++) {
      await service.logSet(profileId, {
        workoutExerciseId: ex.id,
        setNumber: n,
        setType: "WORKING",
        weightKg: 50,
        reps: ex.repRangeMax,
        rir: ex.targetRir,
      });
    }
  }
  if (dolor) {
    const out = await service.applySyncOps(profileId, sessionId, [
      {
        key: `PAIN:${exercises[0].id}`,
        seq: 1,
        kind: "SET_PAIN_SKIP",
        payload: { workoutExerciseId: exercises[0].id, area: "ELBOW" },
      },
    ]);
    expect(out.results).toEqual([
      { key: `PAIN:${exercises[0].id}`, seq: 1, ok: true },
    ]);
  }
  await service.finishSession(profileId, sessionId, {}, now);
  return { sessionId, exercises };
}

describe("saltado por molestias", () => {
  it("no baja el cumplimiento de la sesión y queda registrado por zona", async () => {
    await entrenar("2026-07-14", 0, true);
    const ctx = await getTrainingContext(profileId, "2026-07-01", "2026-07-15");
    expect(ctx.sessions[0].completionRate).toBe(1);
    expect(ctx.painAreas).toMatchObject([
      { area: "ELBOW", sessions: 1, reasonCode: "PAIN_SKIP_ONCE" },
    ]);
  });

  it("saltárselo sin más SÍ baja el cumplimiento, hasta que se explica a posteriori", async () => {
    const { exercises } = await entrenar("2026-07-14", 0);
    const antes = await getTrainingContext(
      profileId,
      "2026-07-01",
      "2026-07-15",
    );
    expect(antes.sessions[0].completionRate).toBeLessThan(1);

    await service.setPainSkip(profileId, exercises[0].id, "KNEE");
    const despues = await getTrainingContext(
      profileId,
      "2026-07-01",
      "2026-07-15",
    );
    expect(despues.sessions[0].completionRate).toBe(1);

    await service.setPainSkip(profileId, exercises[0].id, null);
    const deshecho = await getTrainingContext(
      profileId,
      "2026-07-01",
      "2026-07-15",
    );
    expect(deshecho.sessions[0].completionRate).toBeLessThan(1);
    expect(deshecho.painAreas).toEqual([]);
  });

  it("al volver compara con la última vez buena y no sube la carga", async () => {
    await entrenar("2026-07-07");
    const sinDolor = await repo.previewTemplateSession(
      profileId,
      templateId,
      "2026-07-14",
    );
    const subida = buildSuggestions(sinDolor!)[sinDolor!.exercises[0].id];
    expect(subida.action).toBe("INCREASE_LOAD");

    // Dos series y a casa: el codo. No es una exposición comparable.
    await entrenar("2026-07-14", 1, true);
    const vuelta = await repo.previewTemplateSession(
      profileId,
      templateId,
      "2026-07-21",
    );
    const ex = vuelta!.exercises[0];
    expect(ex.lastTime?.localDate).toBe("2026-07-07");
    expect(ex.lastPainSkip).toEqual({ localDate: "2026-07-14", area: "ELBOW" });
    const s = buildSuggestions(vuelta!)[ex.id];
    expect(s.suggestedWeightKg).toBe(50);
    expect(s.reasonCode).toBe("RECOVERY_VETO");
    expect(s.explanation).toContain("el codo");

    // Hecho sin molestias: la marca se apaga sola.
    await entrenar("2026-07-21");
    const siguiente = await repo.previewTemplateSession(
      profileId,
      templateId,
      "2026-07-28",
    );
    expect(siguiente!.exercises[0].lastPainSkip).toBeNull();
  });

  it("nadie marca la sesión de otro", async () => {
    const { exercises } = await entrenar("2026-07-14");
    await expect(
      service.setPainSkip(ajenoId, exercises[0].id, "ELBOW"),
    ).rejects.toThrow();
    const fila = await prisma.workoutExercise.findUniqueOrThrow({
      where: { id: exercises[0].id },
    });
    expect(fila.painSkipArea).toBeNull();
  });
});
