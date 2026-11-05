-- Fase 3 (propuesta 0004): agenda operativa, contactos por negocio y ARCO.
--
-- Los contactos dejan de ser globales: se aíslan por negocio con unicidad
-- (businessId, phone) y se añade la marca de oposición. Las citas ganan la
-- traza de cancelación. El backfill toma el negocio de la primera conversación,
-- propuesta o cita del contacto; si no hay ninguna, el negocio más antiguo.

ALTER TABLE "Contact" ADD COLUMN "businessId" TEXT;
ALTER TABLE "Contact" ADD COLUMN "doNotContact" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Contact" ADD COLUMN "optedOutAt" TIMESTAMP(3);

UPDATE "Contact" AS c
SET "businessId" = COALESCE(
  (
    SELECT conv."businessId"
    FROM "Conversation" AS conv
    WHERE conv."contactId" = c."id"
    ORDER BY conv."createdAt" ASC
    LIMIT 1
  ),
  (
    SELECT d."businessId"
    FROM "AppointmentDraft" AS d
    WHERE d."contactId" = c."id"
    ORDER BY d."createdAt" ASC
    LIMIT 1
  ),
  (
    SELECT a."businessId"
    FROM "Appointment" AS a
    WHERE a."contactId" = c."id"
    ORDER BY a."createdAt" ASC
    LIMIT 1
  ),
  (
    SELECT b."id"
    FROM "Business" AS b
    ORDER BY b."createdAt" ASC
    LIMIT 1
  )
);

-- Si queda un contacto sin negocio, no se borra silenciosamente: la migración
-- se detiene para que un humano le asigne el negocio correcto. El fallback al
-- negocio más antiguo solo aplica cuando no hay conversación, propuesta ni cita
-- de la que inferirlo.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Contact" WHERE "businessId" IS NULL) THEN
    RAISE EXCEPTION 'Hay contactos sin businessId. Asigna un negocio antes de aplicar esta migración; no se borraron datos.';
  END IF;
END $$;

ALTER TABLE "Contact" ALTER COLUMN "businessId" SET NOT NULL;

DROP INDEX "Contact_phone_key";

CREATE UNIQUE INDEX "Contact_businessId_phone_key" ON "Contact"("businessId", "phone");
CREATE INDEX "Contact_businessId_name_idx" ON "Contact"("businessId", "name");
CREATE INDEX "Contact_businessId_createdAt_idx" ON "Contact"("businessId", "createdAt");

ALTER TABLE "Contact"
ADD CONSTRAINT "Contact_businessId_fkey"
FOREIGN KEY ("businessId") REFERENCES "Business"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Appointment" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "Appointment" ADD COLUMN "cancelReason" TEXT NOT NULL DEFAULT '';

CREATE INDEX "Appointment_businessId_status_startAt_idx"
ON "Appointment"("businessId", "status", "startAt");
CREATE INDEX "Appointment_contactId_startAt_idx"
ON "Appointment"("contactId", "startAt");
CREATE INDEX "Appointment_conversationId_idx"
ON "Appointment"("conversationId");

ALTER TYPE "ActivityKind" ADD VALUE IF NOT EXISTS 'APPOINTMENT_CANCELLED';
ALTER TYPE "ActivityKind" ADD VALUE IF NOT EXISTS 'APPOINTMENT_RESCHEDULED';
ALTER TYPE "ActivityKind" ADD VALUE IF NOT EXISTS 'CONTACT_UPDATED';
ALTER TYPE "ActivityKind" ADD VALUE IF NOT EXISTS 'CONTACT_EXPORTED';
ALTER TYPE "ActivityKind" ADD VALUE IF NOT EXISTS 'CONTACT_OPTED_OUT';
ALTER TYPE "ActivityKind" ADD VALUE IF NOT EXISTS 'CONTACT_OPTED_IN';
