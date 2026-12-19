-- Ejercicios saltados por molestias: en qué zona (enum PainArea). Aditiva y
-- anulable: las sesiones anteriores se quedan como estaban.
ALTER TABLE "WorkoutExercise" ADD COLUMN "painSkipArea" TEXT;
