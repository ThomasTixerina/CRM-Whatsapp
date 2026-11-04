-- CreateEnum
CREATE TYPE "MessageDeliveryStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED');

-- AlterEnum
ALTER TYPE "AgentJobKind" ADD VALUE 'OUTBOUND';

-- AlterTable
ALTER TABLE "AgentJob" ADD COLUMN     "dedupeKey" TEXT;

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "reminderTemplate" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "reminderTemplateLanguage" TEXT NOT NULL DEFAULT 'es_MX',
ADD COLUMN     "whatsappNumber" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "deliveryStatus" "MessageDeliveryStatus",
ADD COLUMN     "externalId" TEXT,
ADD COLUMN     "outboundAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sendError" TEXT,
ADD COLUMN     "sentAt" TIMESTAMP(3),
ADD COLUMN     "templateName" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "AgentJob_dedupeKey_key" ON "AgentJob"("dedupeKey");

-- CreateIndex
CREATE INDEX "Message_deliveryStatus_idx" ON "Message"("deliveryStatus");
