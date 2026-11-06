import { randomBytes, createHash } from "node:crypto";
import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import { scheduleReminder } from "@/server/schedule/tasks";
import { syncAppointmentToCalendar } from "@/server/integrations/google/calendar";
import { enqueueAppointmentEvent } from "@/server/integrations/events";

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // token de confirmación: 12 h (criterio 6)

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

// iCalUID determinístico: derivado del id del draft, que se mapea 1:1 con la
// cita (Appointment.draftId es único). Un reintento sobre el mismo draft produce
// el mismo iCalUID y no duplica el evento (criterio 7).
export function icalUidForDraft(draftId: string): string {
  return `atiende-${draftId}`;
}

// Crea una propuesta de cita (paso 1). Descarta propuestas pendientes previas de
// la misma conversación para que solo haya una vigente.
export async function proposeAppointment(input: {
  businessId: string;
  conversationId: string;
  contactId?: string | null;
  serviceId?: string | null;
  startAt: Date;
  endAt: Date;
}): Promise<{ ok: true; draftId: string }> {
  await prisma.appointmentDraft.updateMany({
    where: { conversationId: input.conversationId, status: "PENDING" },
    data: { status: "DISCARDED" },
  });

  // El token bruto no se entrega al cliente: el consentimiento se verifica con
  // el mensaje posterior + `tokenExpiresAt` (ver confirmAppointment). El hash
  // queda como nonce único del draft y permite migrar a un enlace de
  // confirmación sin cambiar el esquema (ADR-0004).
  const raw = randomBytes(32).toString("base64url");
  const draft = await prisma.appointmentDraft.create({
    data: {
      businessId: input.businessId,
      conversationId: input.conversationId,
      contactId: input.contactId ?? null,
      serviceId: input.serviceId ?? null,
      startAt: input.startAt,
      endAt: input.endAt,
      tokenHash: hashToken(raw),
      tokenExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
    },
  });
  return { ok: true, draftId: draft.id };
}

// Cierra la confirmación: recordatorio local + escritura idempotente en
// Calendar. Calendar es best-effort: si Google falla, la cita local sigue
// valiendo y un reintento de confirmación vuelve a sincronizar.
async function finalizeAppointment(appointment: {
  id: string;
  businessId: string;
  conversationId: string;
  startAt: Date;
}): Promise<void> {
  await scheduleReminder({
    businessId: appointment.businessId,
    conversationId: appointment.conversationId,
    appointmentId: appointment.id,
    startAt: appointment.startAt,
  });
  try {
    await syncAppointmentToCalendar(appointment.id);
  } catch (error) {
    log.warn({ appointmentId: appointment.id, err: error }, "error sincronizando la cita con Calendar");
  }
  try {
    await enqueueAppointmentEvent({
      businessId: appointment.businessId,
      appointmentId: appointment.id,
      type: "appointment.confirmed",
      dedupeKey: `appointment.confirmed:${appointment.id}`,
    });
  } catch (error) {
    // El correo es un efecto secundario: si el outbox falla, la cita sigue
    // confirmada y el fallo queda en el log para revisión.
    log.warn(
      { appointmentId: appointment.id, err: error },
      "no se pudo encolar el correo de confirmación",
    );
  }
}

// Consume la propuesta y crea la cita (paso 2). Ningún Appointment existe sin un
// draft confirmado con token vigente. Idempotente: un reintento devuelve la cita
// ya creada en vez de duplicarla.
// `clientMessageAt` es la fecha del mensaje del cliente que originó este turno:
// la propuesta debe ser anterior para que la confirmación sea un acto posterior
// y no una invención del modelo en el mismo turno (ADR-0004).
export async function confirmAppointment(
  conversationId: string,
  clientMessageAt: Date | null,
  options: { simulate?: boolean } = {},
): Promise<{ ok: true; appointmentId: string } | { ok: false; reason: string }> {
  const now = new Date();
  // La propuesta más reciente, esté pendiente o ya confirmada (para que un
  // reintento devuelva la cita existente en vez de un error confuso).
  const draft = await prisma.appointmentDraft.findFirst({
    where: { conversationId, status: { in: ["PENDING", "CONFIRMED"] } },
    orderBy: { createdAt: "desc" },
  });
  if (!draft) {
    return { ok: false, reason: "No hay ninguna propuesta de cita pendiente por confirmar." };
  }

  if (draft.status === "CONFIRMED") {
    const existing = await prisma.appointment.findUnique({ where: { draftId: draft.id } });
    if (existing) {
      if (!options.simulate) await finalizeAppointment(existing);
      return { ok: true, appointmentId: existing.id };
    }
    return { ok: false, reason: "No hay ninguna propuesta de cita pendiente por confirmar." };
  }

  if (draft.tokenExpiresAt.getTime() <= now.getTime()) {
    await prisma.appointmentDraft.update({ where: { id: draft.id }, data: { status: "EXPIRED" } });
    return { ok: false, reason: "La propuesta de cita expiró (pasaron más de 12 horas). Propón una nueva." };
  }

  // Consentimiento verificable (ADR-0004): la propuesta tiene que ser anterior
  // al mensaje del cliente que originó el turno. Sin esta puerta el modelo
  // podría llamar a propose y confirm en el mismo turno e inventar el "sí".
  if (!clientMessageAt || draft.createdAt.getTime() >= clientMessageAt.getTime()) {
    return {
      ok: false,
      reason:
        "La propuesta acaba de crearse. Pídele al cliente que confirme en su siguiente mensaje antes de agendar.",
    };
  }

  const existing = await prisma.appointment.findUnique({ where: { draftId: draft.id } });
  if (existing) {
    if (!options.simulate) await finalizeAppointment(existing);
    return { ok: true, appointmentId: existing.id };
  }

  try {
    const appointment = await prisma.appointment.create({
      data: {
        businessId: draft.businessId,
        conversationId: draft.conversationId,
        contactId: draft.contactId,
        serviceId: draft.serviceId,
        draftId: draft.id,
        startAt: draft.startAt,
        endAt: draft.endAt,
        iCalUID: icalUidForDraft(draft.id),
      },
    });
    await prisma.appointmentDraft.update({ where: { id: draft.id }, data: { status: "CONFIRMED" } });
    if (!options.simulate) await finalizeAppointment(appointment);
    return { ok: true, appointmentId: appointment.id };
  } catch (error) {
    // Carrera de confirmación: el único en `draftId` deja pasar a uno solo.
    if (isUniqueViolation(error)) {
      const winner = await prisma.appointment.findUnique({ where: { draftId: draft.id } });
      if (winner) {
        if (!options.simulate) await finalizeAppointment(winner);
        return { ok: true, appointmentId: winner.id };
      }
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
