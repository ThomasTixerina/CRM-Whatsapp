import "server-only";
import { prisma } from "@/lib/db";
import { log } from "@/lib/log";
import {
  AGENDA_FILTERS,
  addDays,
  dateKeyInTimeZone,
  fmtAgendaDay,
  fmtAgendaTime,
  parseAgendaDate,
  parseAgendaFilter,
  todayKey,
  toDatetimeLocalValue,
  zonedLocalToUtc,
  type AgendaFilter,
} from "@/lib/agenda-dates";
import { trimTrailingDots } from "@/lib/format";
import { recordActivity } from "@/server/safety/activity";
import { publishRealtimeEvent } from "@/server/realtime/events";
import { scheduleReminder } from "@/server/schedule/tasks";
import {
  cancelAppointmentEvent,
  fetchExternalBusy,
  updateAppointmentEventTime,
} from "@/server/integrations/google/calendar";
import { validateProposedSlot } from "@/server/appointments/slots";
import { enqueueAppointmentEvent } from "@/server/integrations/events";
import type { AppointmentStatus, Prisma } from "@/generated/prisma/client";

// Agenda operativa del panel (propuesta 0004, fase 3). El asistente sigue
// creando citas con el flujo de dos pasos; aquí el equipo las consulta,
// cancela o reprograma. Las citas de conversaciones `isTest` nunca aparecen.

export {
  AGENDA_FILTERS,
  addDays,
  dateKeyInTimeZone,
  fmtAgendaDay,
  fmtAgendaTime,
  parseAgendaDate,
  parseAgendaFilter,
  todayKey,
  toDatetimeLocalValue,
  zonedLocalToUtc,
  type AgendaFilter,
};

const listInclude = {
  contact: { select: { id: true, name: true, phone: true } },
  service: { select: { id: true, name: true } },
  conversation: {
    select: {
      id: true,
      channel: true,
      contact: { select: { id: true, name: true, phone: true } },
    },
  },
} satisfies Prisma.AppointmentInclude;

const detailInclude = {
  ...listInclude,
  scheduledTasks: {
    where: { status: "PENDING" as const },
    select: { id: true, runAt: true },
  },
} satisfies Prisma.AppointmentInclude;

export type AgendaAppointment = Prisma.AppointmentGetPayload<{ include: typeof listInclude }>;
export type AgendaAppointmentDetail = Prisma.AppointmentGetPayload<{
  include: typeof detailInclude;
}>;

export type AgendaCounts = { total: number; booked: number; cancelled: number };

export async function listAgenda(input: {
  businessId: string;
  date: string;
  status: AgendaFilter;
  search: string;
  timeZone: string;
}): Promise<{ appointments: AgendaAppointment[]; counts: AgendaCounts }> {
  // La ventana de 48 h alrededor del mediodía UTC cubre el día local completo
  // en cualquier zona (UTC-12 a UTC+14), incluido el borde tardío de UTC-12;
  // luego se filtra por fecha local.
  const anchor = new Date(`${input.date}T12:00:00.000Z`);
  const from = new Date(anchor.getTime() - 48 * 3600 * 1000);
  const to = new Date(anchor.getTime() + 48 * 3600 * 1000);

  const where: Prisma.AppointmentWhereInput = {
    businessId: input.businessId,
    startAt: { gte: from, lte: to },
    conversation: { isTest: false },
  };
  if (input.status !== "all") where.status = input.status as AppointmentStatus;

  const rows = await prisma.appointment.findMany({
    where,
    include: listInclude,
    orderBy: { startAt: "asc" },
  });

  const dayRows = rows.filter(
    (row) => dateKeyInTimeZone(row.startAt, input.timeZone) === input.date,
  );

  const needle = input.search.trim().toLowerCase();
  const appointments = needle
    ? dayRows.filter((row) => {
        const name = (row.contact?.name || row.conversation.contact?.name || "").toLowerCase();
        const phone = row.contact?.phone || row.conversation.contact?.phone || "";
        return name.includes(needle) || phone.includes(needle);
      })
    : dayRows;

  return {
    appointments,
    counts: {
      total: dayRows.length,
      booked: dayRows.filter((row) => row.status === "BOOKED").length,
      cancelled: dayRows.filter((row) => row.status === "CANCELLED").length,
    },
  };
}

export async function getAgendaAppointment(input: {
  businessId: string;
  appointmentId: string;
}): Promise<AgendaAppointmentDetail | null> {
  return prisma.appointment.findFirst({
    where: {
      id: input.appointmentId,
      businessId: input.businessId,
      conversation: { isTest: false },
    },
    include: detailInclude,
  });
}

export type AgendaMutationResult =
  | { ok: true; calendar: "cancelled" | "updated" | "created" | "skipped" | "failed" }
  | { ok: false; error: string };

export async function cancelAppointment(input: {
  businessId: string;
  appointmentId: string;
  actorName: string;
  reason: string;
}): Promise<AgendaMutationResult> {
  const appointment = await prisma.appointment.findFirst({
    where: {
      id: input.appointmentId,
      businessId: input.businessId,
      conversation: { isTest: false },
    },
    include: {
      business: {
        select: { id: true, timezone: true, safeMode: true, oauthAccount: { select: { id: true } } },
      },
      contact: { select: { name: true, phone: true } },
      service: { select: { name: true } },
    },
  });
  if (!appointment) return { ok: false, error: "Cita no encontrada." };
  if (appointment.status === "CANCELLED") return { ok: true, calendar: "skipped" };

  const reason = input.reason.trim() || "Cancelada desde el panel";
  await prisma.$transaction([
    prisma.appointment.update({
      where: { id: appointment.id },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: reason },
    }),
    prisma.schedulerTask.updateMany({
      where: {
        appointmentId: appointment.id,
        kind: "SEND_REMINDER",
        status: "PENDING",
      },
      data: {
        status: "SKIPPED",
        skippedReason: "La cita fue cancelada desde el panel.",
        doneAt: new Date(),
        lockedBy: null,
        lockedAt: null,
      },
    }),
  ]);

  let calendar: "cancelled" | "skipped" | "failed" = "skipped";
  if (!appointment.business.safeMode) {
    if (appointment.googleEventId || appointment.business.oauthAccount) {
      try {
        const result = await cancelAppointmentEvent({
          businessId: appointment.businessId,
          googleEventId: appointment.googleEventId,
          iCalUID: appointment.iCalUID,
        });
        calendar = result.ok ? (result.cancelled ? "cancelled" : "skipped") : "failed";
        if (!result.ok) {
          log.warn(
            { appointmentId: appointment.id, error: result.error },
            "no se pudo cancelar el evento de Calendar",
          );
        }
      } catch (error) {
        calendar = "failed";
        log.warn({ appointmentId: appointment.id, err: error }, "error cancelando el evento");
      }
    }
  }

  const patient = trimTrailingDots(appointment.contact?.name || appointment.contact?.phone || "Paciente");
  await recordActivity({
    businessId: input.businessId,
    conversationId: appointment.conversationId,
    contactId: appointment.contactId,
    kind: "APPOINTMENT_CANCELLED",
    summary:
      `Cita de ${patient} cancelada por ${input.actorName}: ${reason}` +
      (appointment.service?.name ? ` (${appointment.service.name})` : "") +
      (calendar === "failed" ? "; el evento de Calendar no se pudo cancelar" : "") +
      ".",
  });
  await publishRealtimeEvent({
    businessId: input.businessId,
    type: "appointment.cancelled",
    payload: { appointmentId: appointment.id, conversationId: appointment.conversationId },
  }).catch(() => undefined);

  try {
    await enqueueAppointmentEvent({
      businessId: input.businessId,
      appointmentId: appointment.id,
      type: "appointment.cancelled",
      dedupeKey: `appointment.cancelled:${appointment.id}`,
    });
  } catch (error) {
    log.warn(
      { appointmentId: appointment.id, err: error },
      "no se pudo encolar el correo de cancelación",
    );
  }

  return { ok: true, calendar };
}

export async function rescheduleAppointment(input: {
  businessId: string;
  appointmentId: string;
  startAt: Date;
  actorName: string;
}): Promise<AgendaMutationResult> {
  const appointment = await prisma.appointment.findFirst({
    where: {
      id: input.appointmentId,
      businessId: input.businessId,
      conversation: { isTest: false },
    },
    include: {
      business: {
        select: {
          id: true,
          timezone: true,
          safeMode: true,
          oauthAccount: { select: { id: true } },
          hours: true,
        },
      },
      contact: { select: { name: true, phone: true } },
      service: { select: { name: true, durationMinutes: true } },
    },
  });
  if (!appointment) return { ok: false, error: "Cita no encontrada." };
  if (appointment.status !== "BOOKED") {
    return { ok: false, error: "La cita está cancelada; no se puede reprogramar." };
  }
  if (Number.isNaN(input.startAt.getTime())) {
    return { ok: false, error: "La fecha y hora no son válidas." };
  }
  if (input.startAt.getTime() === appointment.startAt.getTime()) {
    return { ok: true, calendar: "skipped" };
  }

  const durationMinutes =
    appointment.service?.durationMinutes ??
    Math.max(5, Math.round((appointment.endAt.getTime() - appointment.startAt.getTime()) / 60_000));
  const endAt = new Date(input.startAt.getTime() + durationMinutes * 60_000);

  const windowStart = new Date(input.startAt.getTime() - 6 * 3600 * 1000);
  const windowEnd = new Date(endAt.getTime() + 6 * 3600 * 1000);
  const existing = await prisma.appointment.findMany({
    where: {
      businessId: input.businessId,
      status: "BOOKED",
      id: { not: appointment.id },
      startAt: { lt: windowEnd },
      endAt: { gt: windowStart },
      conversation: { isTest: false },
    },
    select: { startAt: true, endAt: true },
  });

  let externalBusy: Array<{ startAt: Date; endAt: Date }> = [];
  if (appointment.business.oauthAccount) {
    const busy = await fetchExternalBusy({
      businessId: input.businessId,
      timeMin: windowStart,
      timeMax: windowEnd,
      timezone: appointment.business.timezone,
    });
    if (!busy.ok) {
      log.warn(
        { appointmentId: appointment.id, error: busy.error },
        "no se pudo consultar FreeBusy al reprogramar",
      );
      return {
        ok: false,
        error: "No se pudo verificar el calendario en este momento. Revisa la conexión de Google Calendar en Integraciones e intenta de nuevo.",
      };
    }
    externalBusy = busy.busy;
  }

  const validation = validateProposedSlot({
    timezone: appointment.business.timezone,
    hours: appointment.business.hours,
    existing: [...existing, ...externalBusy],
    startAt: input.startAt,
    durationMinutes,
  });
  if (!validation.ok) return { ok: false, error: validation.reason };

  await prisma.$transaction([
    prisma.appointment.update({
      where: { id: appointment.id },
      data: { startAt: input.startAt, endAt },
    }),
    prisma.schedulerTask.updateMany({
      where: {
        appointmentId: appointment.id,
        kind: "SEND_REMINDER",
        status: "PENDING",
      },
      data: {
        status: "SKIPPED",
        skippedReason: "La cita fue reprogramada; se crea un recordatorio nuevo.",
        doneAt: new Date(),
        lockedBy: null,
        lockedAt: null,
      },
    }),
  ]);

  await scheduleReminder({
    businessId: appointment.businessId,
    conversationId: appointment.conversationId,
    appointmentId: appointment.id,
    startAt: input.startAt,
  });

  let calendar: "updated" | "created" | "skipped" | "failed" = "skipped";
  if (!appointment.business.safeMode) {
    if (appointment.googleEventId || appointment.business.oauthAccount) {
      try {
        const result = await updateAppointmentEventTime(appointment.id);
        if (result.ok) calendar = result.created ? "created" : "updated";
        else {
          calendar = "failed";
          log.warn(
            { appointmentId: appointment.id, error: result.error },
            "no se pudo mover el evento de Calendar",
          );
        }
      } catch (error) {
        calendar = "failed";
        log.warn({ appointmentId: appointment.id, err: error }, "error moviendo el evento");
      }
    }
  }

  const patient = trimTrailingDots(appointment.contact?.name || appointment.contact?.phone || "Paciente");
  const before = new Intl.DateTimeFormat("es-MX", {
    timeZone: appointment.business.timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(appointment.startAt);
  const after = new Intl.DateTimeFormat("es-MX", {
    timeZone: appointment.business.timezone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(input.startAt);
  await recordActivity({
    businessId: input.businessId,
    conversationId: appointment.conversationId,
    contactId: appointment.contactId,
    kind: "APPOINTMENT_RESCHEDULED",
    summary:
      `Cita de ${patient} reprogramada por ${input.actorName}: ${before} → ${after}` +
      (appointment.service?.name ? ` (${appointment.service.name})` : "") +
      (calendar === "failed" ? "; el evento de Calendar no se pudo mover" : "") +
      ".",
  });
  await publishRealtimeEvent({
    businessId: input.businessId,
    type: "appointment.rescheduled",
    payload: { appointmentId: appointment.id, conversationId: appointment.conversationId },
  }).catch(() => undefined);

  try {
    await enqueueAppointmentEvent({
      businessId: input.businessId,
      appointmentId: appointment.id,
      type: "appointment.rescheduled",
      dedupeKey: `appointment.rescheduled:${appointment.id}:${appointment.startAt.toISOString()}:${input.startAt.toISOString()}`,
      previousStartAt: appointment.startAt,
    });
  } catch (error) {
    log.warn(
      { appointmentId: appointment.id, err: error },
      "no se pudo encolar el correo de reprogramación",
    );
  }

  return { ok: true, calendar };
}

/** Cancela recordatorios pendientes al marcar un contacto como “no contactar”. */
export async function skipRemindersForContact(input: {
  businessId: string;
  contactId: string;
  reason: string;
}): Promise<number> {
  const appointments = await prisma.appointment.findMany({
    where: { businessId: input.businessId, contactId: input.contactId },
    select: { id: true },
  });
  if (appointments.length === 0) return 0;
  const result = await prisma.schedulerTask.updateMany({
    where: {
      appointmentId: { in: appointments.map((a) => a.id) },
      kind: "SEND_REMINDER",
      status: "PENDING",
    },
    data: {
      status: "SKIPPED",
      skippedReason: input.reason,
      doneAt: new Date(),
      lockedBy: null,
      lockedAt: null,
    },
  });
  return result.count;
}
