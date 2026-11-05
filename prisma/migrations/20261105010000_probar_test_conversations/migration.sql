-- Simulador de Probar (propuesta 0003, fase 2)
--
-- Las conversaciones de prueba usan el motor real pero se excluyen de la
-- bandeja, de las métricas y de los efectos externos (WhatsApp/Calendar).

ALTER TABLE "Conversation"
ADD COLUMN "isTest" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX "Conversation_businessId_isTest_idx" ON "Conversation"("businessId", "isTest");
