import { addDays } from "@/core/dates";
import { assessPerformance } from "@/core/insights";
import { findIntake } from "@/server/repositories/intake.repo";
import { getTodayOverview } from "@/server/repositories/workout.repo";
import {
  getBodyProgress,
  todayForProfile,
} from "@/server/services/body.service";
import { getCycleOverview } from "@/server/services/cycle.service";
import { getTrainingAnalysis } from "@/server/services/fatigue.service";
import { getCalorieAdjustment } from "@/server/services/nutrition-adjustment.service";
import { getWithingsConnection } from "@/server/services/withings.service";

/**
 * Todo lo que enseña la pantalla de inicio, leído una vez.
 *
 * No calcula nada propio: reúne lo que ya dicen los motores de cuerpo, ciclo,
 * calorías y entrenamiento, exactamente el mismo resultado que enseñan las
 * pantallas de detalle. Así la portada y el detalle no pueden contradecirse.
 */
export async function getHomeView(profileId: string, now: Date = new Date()) {
  const todayLocalDate = todayForProfile(now);
  const yesterdayLocalDate = addDays(todayLocalDate, -1);
  // Un fallo leyendo el entrenamiento no puede dejar sin portada.
  const training = await getTrainingAnalysis(profileId, now).catch(() => null);
  const performance = training ? assessPerformance(training) : null;

  const [body, adjustment, week, scale, intakeToday, intakeYesterday] =
    await Promise.all([
      getBodyProgress(profileId, now, training),
      getCalorieAdjustment(profileId, now, performance),
      getTodayOverview(profileId, now),
      getWithingsConnection(profileId),
      findIntake(profileId, todayLocalDate),
      findIntake(profileId, yesterdayLocalDate),
    ]);
  const cycle = await getCycleOverview(profileId, now, {
    adjustment,
    performanceTrend: performance?.trend ?? null,
  });

  return {
    todayLocalDate,
    yesterdayLocalDate,
    body,
    adjustment,
    cycle,
    week,
    scale,
    training,
    performance,
    intakeToday,
    intakeYesterday,
  };
}

export type HomeView = Awaited<ReturnType<typeof getHomeView>>;
