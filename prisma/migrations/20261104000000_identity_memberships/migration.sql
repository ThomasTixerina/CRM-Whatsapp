-- Identidad y permisos (propuesta 0002, fase 1)
--
-- 1. El rol deja de ser global (`User.role`) y pasa a ser una relación con el
--    negocio (`Membership.role`).
-- 2. Se añaden invitaciones de un solo uso y solicitudes de acceso con
--    aprobación.
-- 3. Los usuarios existentes reciben una membresía en el negocio más antiguo
--    antes de eliminar la columna vieja.

-- CreateEnum
CREATE TYPE "MembershipRole" AS ENUM ('OWNER', 'ADMIN', 'AGENT', 'VIEWER');

-- CreateEnum
CREATE TYPE "AccessRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.

ALTER TYPE "ActivityKind" ADD VALUE 'ACCESS_REQUESTED';
ALTER TYPE "ActivityKind" ADD VALUE 'ACCESS_APPROVED';
ALTER TYPE "ActivityKind" ADD VALUE 'ACCESS_REJECTED';
ALTER TYPE "ActivityKind" ADD VALUE 'INVITATION_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'INVITATION_ACCEPTED';
ALTER TYPE "ActivityKind" ADD VALUE 'INVITATION_REVOKED';
ALTER TYPE "ActivityKind" ADD VALUE 'MEMBERSHIP_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'MEMBERSHIP_ROLE_CHANGED';
ALTER TYPE "ActivityKind" ADD VALUE 'MEMBERSHIP_REVOKED';
ALTER TYPE "ActivityKind" ADD VALUE 'MEMBERSHIP_DEACTIVATED';

-- AlterTable: primeras columnas nuevas (la columna "role" se conserva hasta el
-- backfill para poder traducir ADMIN → OWNER y MEMBER → AGENT).
ALTER TABLE "User"
ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "googleSub" TEXT,
ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "passwordHash" DROP NOT NULL;

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "role" "MembershipRole" NOT NULL DEFAULT 'AGENT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invitation" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "invitedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessRequest" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "googleSub" TEXT,
    "message" TEXT NOT NULL DEFAULT '',
    "businessId" TEXT,
    "status" "AccessRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessRequest_pkey" PRIMARY KEY ("id")
);

-- Backfill: cada usuario existente conserva su nivel de acceso en el negocio
-- más antiguo. Un ADMIN pasa a OWNER; un MEMBER pasa a AGENT. Si la instalación
-- todavía no tiene negocio, no hay membresía que crear (el primer admin la
-- recibirá al crear el negocio o al correr el bootstrap).
INSERT INTO "Membership" ("id", "userId", "businessId", "role", "createdAt", "updatedAt")
SELECT
    'mem_' || replace(gen_random_uuid()::text, '-', ''),
    u."id",
    b."id",
    CASE WHEN u."role" = 'ADMIN' THEN 'OWNER'::"MembershipRole" ELSE 'AGENT'::"MembershipRole" END,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "User" u
CROSS JOIN (
    SELECT "id" FROM "Business" ORDER BY "createdAt" ASC LIMIT 1
) b;

-- DropEnum (después del backfill)
ALTER TABLE "User" DROP COLUMN "role";
DROP TYPE "Role";

-- CreateIndex
CREATE INDEX "Membership_businessId_role_idx" ON "Membership"("businessId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_userId_businessId_key" ON "Membership"("userId", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_tokenHash_key" ON "Invitation"("tokenHash");

-- CreateIndex
CREATE INDEX "Invitation_businessId_email_idx" ON "Invitation"("businessId", "email");

-- CreateIndex
CREATE INDEX "Invitation_email_acceptedAt_idx" ON "Invitation"("email", "acceptedAt");

-- CreateIndex
CREATE INDEX "AccessRequest_status_createdAt_idx" ON "AccessRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AccessRequest_email_status_idx" ON "AccessRequest"("email", "status");

-- Una sola solicitud pendiente por correo. Prisma no modela índices parciales;
-- se declara aquí y la aplicación lo trata como restricción de negocio.
CREATE UNIQUE INDEX "AccessRequest_email_pending_key" ON "AccessRequest"("email") WHERE "status" = 'PENDING';

-- CreateIndex
CREATE UNIQUE INDEX "User_googleSub_key" ON "User"("googleSub");

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRequest" ADD CONSTRAINT "AccessRequest_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRequest" ADD CONSTRAINT "AccessRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
