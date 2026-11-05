-- Bandeja de conversaciones y handoff humano (propuesta 0002, fase 2)
--
-- 1. Un mensaje puede ser de una persona (`HUMAN`) y guarda quién lo escribió.
-- 2. Una conversación registra quién tiene el control humano (`takenById`).
-- 3. La operación de la bandeja deja eventos legibles en `Activity`.

-- AlterEnum
ALTER TYPE "MessageRole" ADD VALUE 'HUMAN';

-- AlterEnum
ALTER TYPE "ActivityKind" ADD VALUE 'HUMAN_REPLY';
ALTER TYPE "ActivityKind" ADD VALUE 'CONVERSATION_TAKEN';
ALTER TYPE "ActivityKind" ADD VALUE 'CONVERSATION_RELEASED';
ALTER TYPE "ActivityKind" ADD VALUE 'CONVERSATION_CLOSED';
ALTER TYPE "ActivityKind" ADD VALUE 'CONVERSATION_REOPENED';

-- AlterTable
ALTER TABLE "Conversation"
ADD COLUMN "takenById" TEXT,
ADD COLUMN "takenAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Message"
ADD COLUMN "authorUserId" TEXT;

-- CreateIndex
CREATE INDEX "Conversation_businessId_takenById_idx" ON "Conversation"("businessId", "takenById");

-- CreateIndex
CREATE INDEX "Message_authorUserId_idx" ON "Message"("authorUserId");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_takenById_fkey" FOREIGN KEY ("takenById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
