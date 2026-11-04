-- CreateEnum
CREATE TYPE "SchedulerTaskKind" AS ENUM ('SEND_REMINDER');

-- CreateEnum
CREATE TYPE "SchedulerTaskStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'SKIPPED', 'FAILED');

-- CreateTable
CREATE TABLE "SchedulerTask" (
    "id" TEXT NOT NULL,
    "kind" "SchedulerTaskKind" NOT NULL DEFAULT 'SEND_REMINDER',
    "status" "SchedulerTaskStatus" NOT NULL DEFAULT 'PENDING',
    "businessId" TEXT NOT NULL,
    "conversationId" TEXT,
    "appointmentId" TEXT,
    "runAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "skippedReason" TEXT,
    "lockedBy" TEXT,
    "lockedAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SchedulerTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SchedulerTask_status_runAt_idx" ON "SchedulerTask"("status", "runAt");

-- CreateIndex
CREATE INDEX "SchedulerTask_businessId_idx" ON "SchedulerTask"("businessId");

-- AddForeignKey
ALTER TABLE "SchedulerTask" ADD CONSTRAINT "SchedulerTask_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerTask" ADD CONSTRAINT "SchedulerTask_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SchedulerTask" ADD CONSTRAINT "SchedulerTask_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
