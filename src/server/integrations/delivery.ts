import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import { recordActivity } from "@/server/safety/activity";
import {
  hasGmailSendScope,
  loadAccessToken,
} from "@/server/integrations/google/oauth";
import {
  buildAppointmentEmail,
  buildRawMessage,
  sendGmailMessage,
} from "@/server/integrations/google/gmail";
import {
  GMAIL_EVENT_LABEL,
  isAppointmentEventType,
  type AppointmentEventPayload,
} from "@/server/integrations/events";
import type {
  IntegrationDelivery,
  IntegrationDeliveryStatus,
  IntegrationEvent,
  IntegrationEventStatus,
} from "@/generated/prisma/client";

// Runner del outbox (ADR-0015). El worker reclama entregas vencidas con
// `FOR UPDATE SKIP LOCKED`, las ejecuta y decide si reintentar. La entrega es
// at-least-once: si el worker muere después de que Gmail aceptó el mensaje y
// antes de marcar DELIVERED, el correo puede repetirse.

const BATCH_SIZE = 10;
const STALE_LOCK_MINUTES = 10;

// 1 envío inicial + 3 reintentos: 1 min, 5 min y 30 min.
export const MAX_DELIVERY_ATTEMPTS = 4;
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000] as const;
const MAX_RETRY_AFTER_MS = 60 * 60 * 1000;

export type DeliveryFailure = {
  error: string;
  retryable: boolean;
  responseStatus?: number;
  retryAfterMs?: number;
};

export function retryDecision(
  attempts: number,
  failure: Pick<DeliveryFailure, "retryable" | "retryAfterMs">,
): { action: "retry"; delayMs: number } | { action: "fail" } {
  if (!failure.retryable) return { action: "fail" };
  if (attempts >= MAX_DELIVERY_ATTEMPTS) return { action: "fail" };

  const base =
    RETRY_DELAYS_MS[
      Math.min(Math.max(attempts - 1, 0), RETRY_DELAYS_MS.length - 1)
    ] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
  const delayMs =
    failure.retryAfterMs != null
      ? Math.max(1000, Math.min(failure.retryAfterMs, MAX_RETRY_AFTER_MS))
      : base;
  return { action: "retry", delayMs };
}

type LoadedEvent = Pick<
  IntegrationEvent,
  "id" | "businessId" | "type" | "payload"
>;

export function parseAppointmentPayload(raw: unknown): AppointmentEventPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (
    typeof value.appointmentId !== "string" ||
    typeof value.conversationId !== "string" ||
    typeof value.startAt !== "string" ||
    typeof value.endAt !== "string"
  ) {
    return null;
  }
  if (
    value.contactId !== null &&
    value.contactId !== undefined &&
    typeof value.contactId !== "string"
  ) {
    return null;
  }
  if (
    value.serviceName !== null &&
    value.serviceName !== undefined &&
    typeof value.serviceName !== "string"
  ) {
    return null;
  }
  if (value.previousStartAt !== undefined && typeof value.previousStartAt !== "string") {
    return null;
  }
  return {
    appointmentId: value.appointmentId,
    conversationId: value.conversationId,
    contactId: (value.contactId as string | null | undefined) ?? null,
    serviceName: (value.serviceName as string | null | undefined) ?? null,
    startAt: value.startAt,
    endAt: value.endAt,
    ...(value.previousStartAt ? { previousStartAt: value.previousStartAt } : {}),
  };
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function eventLabel(type: string): string {
  return isAppointmentEventType(type) ? GMAIL_EVENT_LABEL[type].toLowerCase() : "cita";
}

/**
 * Reclama hasta 10 entregas pendientes o cuyo lock quedó huérfano. Devuelve las
 * filas ya con `attempts` incrementado.
 */
export async function claimDueDeliveries(workerId: string): Promise<IntegrationDelivery[]> {
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "IntegrationDelivery"
    SET "status" = 'PROCESSING',
        "lockedBy" = ${workerId},
        "lockedAt" = now(),
        "attempts" = "attempts" + 1
    WHERE "id" IN (
      SELECT "id"
      FROM "IntegrationDelivery"
      WHERE ("status" = 'PENDING' AND "availableAt" <= now())
         OR ("status" = 'PROCESSING' AND "lockedAt" < now() - (${STALE_LOCK_MINUTES} * interval '1 minute'))
      ORDER BY "availableAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${BATCH_SIZE}
    )
    RETURNING "id"
  `;
  if (claimed.length === 0) return [];
  const ids = claimed.map((row) => row.id);
  return prisma.integrationDelivery.findMany({
    where: { id: { in: ids } },
    orderBy: { availableAt: "asc" },
  });
}

/** Ejecuta una entrega reclamada y deja su estado final o el próximo intento. */
export async function executeDelivery(delivery: IntegrationDelivery): Promise<void> {
  if (delivery.channel !== "GMAIL") {
    await finishSkipped(delivery, "El canal de esta entrega no está implementado.");
    return;
  }

  const event = await prisma.integrationEvent.findUnique({
    where: { id: delivery.eventId },
  });
  if (!event) {
    await finishSkipped(delivery, "El evento de integración ya no existe.");
    return;
  }
  if (!isAppointmentEventType(event.type)) {
    await finishFailure(delivery, event, {
      error: `Tipo de evento desconocido: ${event.type}`,
      retryable: false,
    });
    return;
  }

  const payload = parseAppointmentPayload(event.payload);
  if (!payload) {
    await finishFailure(delivery, event, {
      error: "El evento no tiene datos válidos para armar el correo.",
      retryable: false,
    });
    return;
  }

  const [business, contact, conversation] = await Promise.all([
    prisma.business.findUnique({
      where: { id: event.businessId },
      select: {
        name: true,
        address: true,
        phone: true,
        timezone: true,
        gmailEnabled: true,
        gmailFromName: true,
        oauthAccount: { select: { email: true, scope: true } },
      },
    }),
    payload.contactId
      ? prisma.contact.findFirst({
          where: { id: payload.contactId, businessId: event.businessId },
          select: { name: true, email: true, doNotContact: true },
        })
      : Promise.resolve(null),
    prisma.conversation.findFirst({
      where: { id: payload.conversationId, businessId: event.businessId },
      select: { isTest: true },
    }),
  ]);

  if (!business) {
    await finishSkipped(delivery, "El negocio ya no existe.");
    return;
  }
  if (!business.gmailEnabled) {
    await finishSkipped(delivery, "Gmail está desactivado en el negocio.");
    return;
  }
  if (!contact) {
    await finishSkipped(delivery, "El contacto ya no existe.");
    return;
  }
  if (!contact.email.trim()) {
    await finishSkipped(delivery, "El contacto no tiene correo.");
    return;
  }
  if (contact.doNotContact) {
    await finishSkipped(delivery, "El contacto pidió no ser contactado.");
    return;
  }
  if (!conversation) {
    await finishSkipped(delivery, "La conversación ya no existe.");
    return;
  }
  if (conversation.isTest) {
    await finishSkipped(delivery, "La conversación es de prueba.");
    return;
  }

  const account = business.oauthAccount;
  if (!account) {
    await finishFailure(delivery, event, {
      error: "Cuenta de Google no conectada. Reconecta Google en Integraciones.",
      retryable: false,
    });
    return;
  }
  if (!hasGmailSendScope(account.scope)) {
    await finishFailure(delivery, event, {
      error:
        "La cuenta de Google no autorizó gmail.send. Usa «Reconectar» en Integraciones y acepta el permiso de envío.",
      retryable: false,
    });
    return;
  }

  const startAt = new Date(payload.startAt);
  const endAt = new Date(payload.endAt);
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
    await finishFailure(delivery, event, {
      error: "La fecha de la cita en el evento no es válida.",
      retryable: false,
    });
    return;
  }
  const previousStartAt = payload.previousStartAt
    ? new Date(payload.previousStartAt)
    : null;

  const content = buildAppointmentEmail({
    kind: event.type,
    businessName: business.name,
    businessAddress: business.address,
    businessPhone: business.phone,
    timezone: business.timezone,
    contactName: contact.name,
    serviceName: payload.serviceName,
    startAt,
    previousStartAt,
  });
  const fromName = business.gmailFromName.trim() || business.name;
  const built = buildRawMessage({
    fromName,
    fromEmail: account.email,
    toName: contact.name,
    toEmail: contact.email,
    subject: content.subject,
    text: content.text,
    html: content.html,
  });
  if (!built.ok) {
    await finishFailure(delivery, event, { error: built.error, retryable: false });
    return;
  }

  const token = await loadAccessToken(event.businessId);
  if (!token.ok) {
    const permanent =
      token.error.includes("no conectada") || token.error.includes("descifrar");
    await finishFailure(delivery, event, {
      error: token.error,
      retryable: !permanent,
    });
    return;
  }

  const sent = await sendGmailMessage(token.accessToken, built.raw);
  if (!sent.ok) {
    await finishFailure(delivery, event, {
      error: sent.error,
      retryable: sent.retryable,
      responseStatus: sent.responseStatus,
      retryAfterMs: sent.retryAfterMs,
    });
    return;
  }

  await prisma.integrationDelivery.update({
    where: { id: delivery.id },
    data: {
      status: "DELIVERED",
      responseStatus: 200,
      lastError: null,
      deliveredAt: new Date(),
      lockedBy: null,
      lockedAt: null,
    },
  });
  const patient = contact.name.trim() || "un paciente";
  await recordActivity({
    businessId: event.businessId,
    conversationId: payload.conversationId,
    contactId: payload.contactId,
    kind: "EMAIL_SENT",
    summary: `Correo de ${eventLabel(event.type)} enviado a ${patient}.`,
  });
  await refreshEventStatus(event.id);
  log.info(
    { deliveryId: delivery.id, eventId: event.id },
    "correo de integración entregado",
  );
}

/** El worker llama a esto si `executeDelivery` lanza una excepción inesperada. */
export async function markDeliveryFailed(
  delivery: IntegrationDelivery,
  error: unknown,
): Promise<void> {
  // Si la entrega ya terminó, no se reencola: el correo pudo salir y el fallo
  // ocurrió después (por ejemplo, al registrar la actividad). Reintentar aquí
  // duplicaría un envío que Gmail ya aceptó.
  const current = await prisma.integrationDelivery.findUnique({
    where: { id: delivery.id },
    select: { status: true },
  });
  if (!current || current.status === "DELIVERED" || current.status === "SKIPPED") {
    return;
  }

  const message = error instanceof Error ? error.message : String(error);
  const event = await prisma.integrationEvent.findUnique({
    where: { id: delivery.eventId },
    select: { id: true, businessId: true, type: true, payload: true },
  });
  if (!event) return;
  await finishFailure(delivery, event, { error: message, retryable: true });
}

async function finishSkipped(
  delivery: IntegrationDelivery,
  reason: string,
): Promise<void> {
  await prisma.integrationDelivery.update({
    where: { id: delivery.id },
    data: {
      status: "SKIPPED",
      lastError: reason,
      lockedBy: null,
      lockedAt: null,
    },
  });
  await refreshEventStatus(delivery.eventId);
  log.warn({ deliveryId: delivery.id, reason }, "entrega de integración omitida");
}

async function finishFailure(
  delivery: IntegrationDelivery,
  event: LoadedEvent,
  failure: DeliveryFailure,
): Promise<void> {
  const decision = retryDecision(delivery.attempts, failure);
  const lastError = truncate(failure.error, 500);

  if (decision.action === "retry") {
    await prisma.integrationDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "PENDING",
        availableAt: new Date(Date.now() + decision.delayMs),
        lastError,
        responseStatus: failure.responseStatus ?? null,
        lockedBy: null,
        lockedAt: null,
      },
    });
    await refreshEventStatus(event.id);
    log.warn(
      {
        deliveryId: delivery.id,
        eventId: event.id,
        attempts: delivery.attempts,
        retryInMs: decision.delayMs,
      },
      "entrega de integración se reintentará",
    );
    return;
  }

  await prisma.integrationDelivery.update({
    where: { id: delivery.id },
    data: {
      status: "FAILED",
      availableAt: new Date(),
      lastError,
      responseStatus: failure.responseStatus ?? null,
      lockedBy: null,
      lockedAt: null,
    },
  });
  await recordFailureActivity(event, lastError, failure.retryable);
  await refreshEventStatus(event.id);
  log.error(
    { deliveryId: delivery.id, eventId: event.id, attempts: delivery.attempts },
    "entrega de integración falló definitivamente",
  );
}

async function recordFailureActivity(
  event: LoadedEvent,
  error: string,
  exhausted: boolean,
): Promise<void> {
  const payload = parseAppointmentPayload(event.payload);
  await recordActivity({
    businessId: event.businessId,
    conversationId: payload?.conversationId ?? null,
    contactId: payload?.contactId ?? null,
    kind: "EMAIL_FAILED",
    summary: `No se pudo enviar el correo de ${eventLabel(event.type)}: ${truncate(error, 300)}`,
  });
  if (exhausted) {
    await recordActivity({
      businessId: event.businessId,
      conversationId: payload?.conversationId ?? null,
      contactId: payload?.contactId ?? null,
      kind: "INTEGRATION_FAILED",
      summary: `La entrega del correo de ${eventLabel(event.type)} agotó los reintentos.`,
    });
  }
}

export function statusForDeliveries(
  statuses: IntegrationDeliveryStatus[],
): IntegrationEventStatus {
  if (statuses.length === 0) return "SKIPPED";
  if (statuses.some((status) => status === "PENDING" || status === "PROCESSING")) {
    return "PENDING";
  }
  if (statuses.every((status) => status === "DELIVERED")) return "DELIVERED";
  if (statuses.every((status) => status === "SKIPPED")) return "SKIPPED";
  if (statuses.some((status) => status === "DELIVERED")) return "PARTIAL";
  return "FAILED";
}

export async function refreshEventStatus(eventId: string): Promise<void> {
  const deliveries = await prisma.integrationDelivery.findMany({
    where: { eventId },
    select: { status: true },
  });
  const status = statusForDeliveries(deliveries.map((delivery) => delivery.status));
  await prisma.integrationEvent.updateMany({
    where: { id: eventId },
    data: { status },
  });
}
