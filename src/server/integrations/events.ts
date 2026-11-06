import { prisma } from "@/lib/prisma-client";

// Outbox de integraciones (propuesta 0005, ADR-0015). El dominio encola un
// hecho durable y el worker lo entrega después. Gmail es el primer canal; el
// mismo modelo servirá para Sheets cuando exista.
//
// Reglas de envío: solo se crea el evento si Gmail está activo, el tipo está
// suscrito y el contacto tiene correo, no pidió no ser contactado y la
// conversación no es de prueba. El `dedupeKey` hace idempotente el encolado.

export const GMAIL_EVENT_TYPES = [
  "appointment.confirmed",
  "appointment.cancelled",
  "appointment.rescheduled",
] as const;

export type AppointmentEventType = (typeof GMAIL_EVENT_TYPES)[number];

export const GMAIL_EVENT_LABEL: Record<AppointmentEventType, string> = {
  "appointment.confirmed": "Confirmación de cita",
  "appointment.cancelled": "Cancelación de cita",
  "appointment.rescheduled": "Reprogramación de cita",
};

export type AppointmentEventPayload = {
  appointmentId: string;
  conversationId: string;
  contactId: string | null;
  serviceName: string | null;
  startAt: string;
  endAt: string;
  previousStartAt?: string;
};

export function isAppointmentEventType(value: string): value is AppointmentEventType {
  return (GMAIL_EVENT_TYPES as readonly string[]).includes(value);
}

export type EnqueueEventResult = {
  enqueued: boolean;
  eventId?: string;
  reason?: string;
};

/**
 * Encola una cita como evento de integración y crea su entrega de Gmail.
 * Devuelve `enqueued: false` con un motivo cuando no aplica; un duplicado no es
 * un error. Lanza solo ante fallos inesperados de base de datos.
 */
export async function enqueueAppointmentEvent(input: {
  businessId: string;
  appointmentId: string;
  type: AppointmentEventType;
  dedupeKey: string;
  previousStartAt?: Date | null;
}): Promise<EnqueueEventResult> {
  const appointment = await prisma.appointment.findFirst({
    where: { id: input.appointmentId, businessId: input.businessId },
    select: {
      id: true,
      conversationId: true,
      contactId: true,
      startAt: true,
      endAt: true,
      business: { select: { gmailEnabled: true, gmailEvents: true } },
      contact: { select: { email: true, doNotContact: true } },
      conversation: { select: { isTest: true } },
      service: { select: { name: true } },
    },
  });

  if (!appointment) return { enqueued: false, reason: "Cita no encontrada." };
  if (appointment.conversation.isTest) {
    return { enqueued: false, reason: "La conversación es de prueba." };
  }
  if (!appointment.contact) return { enqueued: false, reason: "La cita no tiene contacto." };
  if (!appointment.contact.email.trim()) {
    return { enqueued: false, reason: "El contacto no tiene correo." };
  }
  if (appointment.contact.doNotContact) {
    return { enqueued: false, reason: "El contacto pidió no ser contactado." };
  }
  if (!appointment.business.gmailEnabled) {
    return { enqueued: false, reason: "Gmail está desactivado." };
  }
  if (!appointment.business.gmailEvents.includes(input.type)) {
    return { enqueued: false, reason: "El evento no está suscrito a Gmail." };
  }

  const payload: AppointmentEventPayload = {
    appointmentId: appointment.id,
    conversationId: appointment.conversationId,
    contactId: appointment.contactId,
    serviceName: appointment.service?.name ?? null,
    startAt: appointment.startAt.toISOString(),
    endAt: appointment.endAt.toISOString(),
    ...(input.previousStartAt
      ? { previousStartAt: input.previousStartAt.toISOString() }
      : {}),
  };

  try {
    const event = await prisma.integrationEvent.create({
      data: {
        businessId: input.businessId,
        type: input.type,
        dedupeKey: input.dedupeKey,
        payload,
        deliveries: {
          create: {
            businessId: input.businessId,
            destinationKey: "gmail",
            channel: "GMAIL",
          },
        },
      },
      select: { id: true },
    });
    return { enqueued: true, eventId: event.id };
  } catch (error) {
    if (isUniqueViolation(error)) {
      const existing = await prisma.integrationEvent.findUnique({
        where: {
          businessId_dedupeKey: {
            businessId: input.businessId,
            dedupeKey: input.dedupeKey,
          },
        },
        select: { id: true },
      });
      return { enqueued: false, eventId: existing?.id, reason: "Evento duplicado." };
    }
    throw error;
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "P2002"
  );
}

export const INTEGRATION_RETENTION_DAYS = 30;

/** Purga eventos y entregas terminales con más de 30 días (ADR-0006). */
export async function purgeIntegrationHistory(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(
    now.getTime() - INTEGRATION_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  const result = await prisma.integrationEvent.deleteMany({
    where: {
      occurredAt: { lt: cutoff },
      status: { in: ["DELIVERED", "PARTIAL", "FAILED", "SKIPPED"] },
    },
  });
  return result.count;
}
