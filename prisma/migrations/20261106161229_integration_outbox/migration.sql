-- CreateEnum
CREATE TYPE "IntegrationChannel" AS ENUM ('GMAIL', 'SHEETS');

-- CreateEnum
CREATE TYPE "IntegrationEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'DELIVERED', 'PARTIAL', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "IntegrationDeliveryStatus" AS ENUM ('PENDING', 'PROCESSING', 'DELIVERED', 'FAILED', 'SKIPPED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityKind" ADD VALUE 'EMAIL_SENT';
ALTER TYPE "ActivityKind" ADD VALUE 'EMAIL_FAILED';
ALTER TYPE "ActivityKind" ADD VALUE 'INTEGRATION_FAILED';

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "gmailEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "gmailEvents" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "gmailFromName" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "IntegrationEvent" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "IntegrationEventStatus" NOT NULL DEFAULT 'PENDING',
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegrationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegrationDelivery" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "destinationKey" TEXT NOT NULL,
    "channel" "IntegrationChannel" NOT NULL,
    "status" "IntegrationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responseStatus" INTEGER,
    "lastError" TEXT,
    "lockedBy" TEXT,
    "lockedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IntegrationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IntegrationEvent_businessId_occurredAt_idx" ON "IntegrationEvent"("businessId", "occurredAt");

-- CreateIndex
CREATE INDEX "IntegrationEvent_status_occurredAt_idx" ON "IntegrationEvent"("status", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationEvent_businessId_dedupeKey_key" ON "IntegrationEvent"("businessId", "dedupeKey");

-- CreateIndex
CREATE INDEX "IntegrationDelivery_status_availableAt_idx" ON "IntegrationDelivery"("status", "availableAt");

-- CreateIndex
CREATE INDEX "IntegrationDelivery_businessId_createdAt_idx" ON "IntegrationDelivery"("businessId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "IntegrationDelivery_eventId_destinationKey_key" ON "IntegrationDelivery"("eventId", "destinationKey");

-- AddForeignKey
ALTER TABLE "IntegrationEvent" ADD CONSTRAINT "IntegrationEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationDelivery" ADD CONSTRAINT "IntegrationDelivery_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "IntegrationEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationDelivery" ADD CONSTRAINT "IntegrationDelivery_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;
