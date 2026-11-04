-- AlterEnum
ALTER TYPE "ConversationStatus" ADD VALUE 'NEEDS_ATTENTION';

-- AlterTable
ALTER TABLE "AssistantBehavior" ADD COLUMN "urgencyTerms" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Business" ADD COLUMN "safeMode" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Business" ADD COLUMN "allowedDomains" TEXT NOT NULL DEFAULT '';

-- CreateEnum
CREATE TYPE "ActivityKind" AS ENUM ('URGENCY', 'HANDOFF', 'APPOINTMENT_PROPOSED', 'APPOINTMENT_CONFIRMED', 'CONTACT_DELETED', 'SIMULATED', 'OTHER');

-- CreateTable
CREATE TABLE "Activity" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "conversationId" TEXT,
    "contactId" TEXT,
    "kind" "ActivityKind" NOT NULL,
    "summary" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Activity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Activity_businessId_createdAt_idx" ON "Activity"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "Activity_conversationId_idx" ON "Activity"("conversationId");

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
