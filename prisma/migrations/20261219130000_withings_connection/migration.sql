-- Conexión con Withings: el peso y el % graso llegan solos de la báscula.
CREATE TABLE "WithingsConnection" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "withingsUserId" TEXT NOT NULL,
    "accessTokenEnc" TEXT NOT NULL,
    "refreshTokenEnc" TEXT NOT NULL,
    "accessTokenExpiresAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "lastUpdateCursor" INTEGER,
    "lastAttemptAt" TIMESTAMP(3),
    "lastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WithingsConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WithingsConnection_profileId_key" ON "WithingsConnection"("profileId");

ALTER TABLE "WithingsConnection" ADD CONSTRAINT "WithingsConnection_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "UserProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
