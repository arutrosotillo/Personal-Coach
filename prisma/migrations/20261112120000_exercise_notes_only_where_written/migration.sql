-- Las notas se quedan SOLO en la variante donde se escribieron.
--
-- `20260904120000_variant_scoped_notes_and_stability` pasó la nota del
-- ejercicio a la variante y, para no perder nada, copió cada nota a TODAS las
-- variantes vivas de su ejercicio. Esa copia es justo el fallo que la migración
-- venía a arreglar, solo que congelado en los datos: "Con bloque azul en la
-- espalda", escrita en el press inclinado en MÁQUINA, apareció en la barra, en
-- las mancuernas y en el multipower el primer día que se usaron. Una nota de
-- montaje en la variante de al lado no es una nota perdida que conservar: es
-- información falsa.
--
-- Qué se borra, y solo eso: una COPIA de aquel relleno que
--
--   1. no está en la variante donde se escribió la nota, y
--   2. nadie ha tocado desde el relleno.
--
-- Dónde se escribió: en la variante que esa persona usaba en la última sesión
-- de ese ejercicio que había EMPEZADO cuando escribió la nota. En producción
-- las nueve notas anteriores al relleno se escribieron todas DENTRO de una
-- sesión (entre su inicio y su fin), así que no es una estimación: es la
-- variante que tenía delante. Si no se puede saber —no había entrenado ese
-- ejercicio, la sesión tenía dos variantes del mismo ejercicio, o la variante
-- de origen ya no tiene fila—, no se borra nada de ese grupo.
--
-- Qué es "no tocada": `updatedAt` anterior al final de aquella migración. Una
-- copia editada después (p. ej. la del multipower, reescrita con su propio
-- montaje) ya es una nota de esa persona sobre esa variante y se queda.
--
-- Idempotente: la segunda vez cada grupo ya tiene una sola fila sin tocar.

DO $$
DECLARE
  corte timestamp(3);
BEGIN
  -- `finished_at` es timestamptz y las columnas de Prisma son `timestamp` en
  -- UTC: se pasa a UTC explícitamente para no depender de la zona horaria de
  -- la sesión (en un Postgres local suele ser la del sistema).
  SELECT (finished_at AT TIME ZONE 'UTC')::timestamp(3)
    INTO corte
    FROM _prisma_migrations
   WHERE migration_name = '20260904120000_variant_scoped_notes_and_stability'
     AND finished_at IS NOT NULL
     AND rolled_back_at IS NULL
   ORDER BY finished_at
   LIMIT 1;

  -- Sin ese registro no hay forma de distinguir una copia de una edición.
  IF corte IS NULL THEN
    RETURN;
  END IF;

  WITH nota AS (
    -- Las copias del relleno comparten persona, ejercicio y `createdAt` (el
    -- de la nota original, al milisegundo).
    SELECT n.id,
           n."profileId",
           n."exerciseVariantId",
           n."createdAt",
           n."updatedAt",
           v."exerciseId",
           count(*) OVER (PARTITION BY n."profileId", v."exerciseId", n."createdAt") AS copias
      FROM "ExerciseNote" n
      JOIN "ExerciseVariant" v ON v.id = n."exerciseVariantId"
     WHERE n."createdAt" < corte
  ),
  grupo AS (
    SELECT DISTINCT "profileId", "exerciseId", "createdAt"
      FROM nota
     WHERE copias > 1
  ),
  sesion AS (
    -- La última sesión de ese ejercicio que ya había empezado al escribir.
    SELECT g."profileId", g."exerciseId", g."createdAt",
           (SELECT ws.id
              FROM "WorkoutSession" ws
              JOIN "Mesocycle" m ON m.id = ws."mesocycleId"
              JOIN "TrainingProgram" tp ON tp.id = m."programId"
              JOIN "WorkoutExercise" we ON we."sessionId" = ws.id
              JOIN "ExerciseVariant" v ON v.id = we."exerciseVariantId"
             WHERE tp."profileId" = g."profileId"
               AND v."exerciseId" = g."exerciseId"
               AND ws."startedAt" <= g."createdAt"
             ORDER BY ws."startedAt" DESC, ws.id DESC
             LIMIT 1) AS "sessionId"
      FROM grupo g
  ),
  origen AS (
    -- La variante de ese ejercicio en esa sesión, si es una sola.
    SELECT s."profileId", s."exerciseId", s."createdAt",
           min(we."exerciseVariantId") AS "variantId"
      FROM sesion s
      JOIN "WorkoutExercise" we ON we."sessionId" = s."sessionId"
      JOIN "ExerciseVariant" v ON v.id = we."exerciseVariantId"
                              AND v."exerciseId" = s."exerciseId"
     GROUP BY s."profileId", s."exerciseId", s."createdAt"
    HAVING count(DISTINCT we."exerciseVariantId") = 1
  )
  DELETE FROM "ExerciseNote" d
   USING nota n, origen o
   WHERE d.id = n.id
     AND n.copias > 1
     AND o."profileId" = n."profileId"
     AND o."exerciseId" = n."exerciseId"
     AND o."createdAt" = n."createdAt"
     AND n."exerciseVariantId" <> o."variantId"
     AND n."updatedAt" <= corte
     -- La nota de origen sigue existiendo: borrar las copias no la deja sin
     -- ninguna fila.
     AND EXISTS (
       SELECT 1 FROM nota k
        WHERE k."profileId" = o."profileId"
          AND k."exerciseId" = o."exerciseId"
          AND k."createdAt" = o."createdAt"
          AND k."exerciseVariantId" = o."variantId"
     );
END $$;
