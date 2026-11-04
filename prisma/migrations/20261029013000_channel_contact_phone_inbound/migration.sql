-- AlterTable
ALTER TABLE "Contact" ADD COLUMN "phone" TEXT;

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN "lastInboundAt" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "Contact_phone_key" ON "Contact"("phone");
