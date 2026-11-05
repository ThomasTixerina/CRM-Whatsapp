import { z } from "zod";
import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import type { Business, BusinessHour, Service } from "@/generated/prisma/client";
import { validateProposedSlot, fmtSlot } from "@/server/appointments/slots";
import { proposeAppointment, confirmAppointment } from "@/server/appointments/draft";
import { hasGoogleAccount } from "@/server/integrations/google/oauth";
import { fetchExternalBusy, type BusyInterval } from "@/server/integrations/google/calendar";
import { recordActivity } from "@/server/safety/activity";
import { publishRealtimeEvent } from "@/server/realtime/events";

// Herramientas base del asistente. Validan argumentos con Zod y corren en el
// worker, así que no importan `server-only`. Las escrituras críticas (citas)
// pasan por el flujo de dos pasos del ADR-0004: proponer → confirmar con token.

export type ToolContext = {
  business: Business;
  hours: BusinessHour[];
  services: Service[];
  conversationId: string;
  contactId: string | null;
  lastUserMessageAt: Date | null;
  /** Conversación del simulador: no toca WhatsApp ni Calendar. */
  isTest: boolean;
};

export type ToolDefinition = {
  name: string;
  description: string;
  parameters: z.ZodType;
  handler: (args: unknown) => Promise<string>;
};

const handoffArgs = z.object({
  motivo: z
    .string()
    .min(1)
    .describe(
      "Motivo breve por el que se pasa a una persona: urgencia, queja, petición explícita de hablar con alguien o pregunta importante fuera de alcance.",
    ),
});

const proposeArgs = z.object({
  startAt: z
    .string()
    .describe("Fecha y hora propuestas en ISO 8601 con zona horaria, por ejemplo 2026-11-02T10:00:00-06:00."),
  serviceName: z.string().optional().describe("Nombre del servicio, si el cliente lo indicó."),
});

const confirmArgs = z.object({});

export function baseTools(ctx: ToolContext): ToolDefinition[] {
  return [
    {
      name: "pasar_con_persona",
      description:
        "Pasa la conversación a una persona del equipo. Úsala cuando el cliente pida hablar con alguien, " +
        "haya una urgencia o una queja, o una pregunta importante que no puedas responder. " +
        "No la uses para trámites que puedas resolver tú.",
      parameters: handoffArgs,
      handler: async (args) => {
        const { motivo } = handoffArgs.parse(args);
        await prisma.conversation.update({
          where: { id: ctx.conversationId },
          data: { status: "HANDOFF", handoffReason: motivo, handoffAt: new Date() },
        });
        await recordActivity({
          businessId: ctx.business.id,
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          kind: "HANDOFF",
          summary: `Traspaso a una persona: ${motivo}`,
          simulated: ctx.isTest,
        });
        await publishRealtimeEvent({
          businessId: ctx.business.id,
          type: "conversation.handoff",
          payload: { conversationId: ctx.conversationId, reason: motivo },
        }).catch(() => undefined);
        return "Conversación pasada a una persona del equipo.";
      },
    },
    {
      name: "propose_appointment",
      description:
        "Crea una PROPUESTA de cita para que el cliente la confirme en su siguiente mensaje. " +
        "No crea la cita todavía: solo valida el hueco y guarda la propuesta. " +
        "Usa la fecha y hora que acordaste con el cliente.",
      parameters: proposeArgs,
      handler: async (args) => {
        const { startAt, serviceName } = proposeArgs.parse(args);
        const start = new Date(startAt);
        if (Number.isNaN(start.getTime())) {
          return "Fecha inválida. Usa formato ISO 8601, por ejemplo 2026-11-02T10:00:00-06:00.";
        }

        const service = serviceName
          ? ctx.services.find((s) => s.name.toLowerCase() === serviceName.toLowerCase())
          : undefined;
        if (serviceName && !service) {
          return `No encontré el servicio "${serviceName}".`;
        }
        const duration = service?.durationMinutes ?? 30;
        const end = new Date(start.getTime() + duration * 60_000);

        const windowStart = new Date(start.getTime() - 6 * 3600 * 1000);
        const windowEnd = new Date(end.getTime() + 6 * 3600 * 1000);
        const existing = await prisma.appointment.findMany({
          where: {
            businessId: ctx.business.id,
            status: "BOOKED",
            startAt: { lt: windowEnd },
            endAt: { gt: windowStart },
            conversation: { isTest: false },
          },
        });

        // FreeBusy externo (criterio 8): si el negocio conectó Google, sus
        // eventos ocupan hueco aunque no existan como Appointment local. Si la
        // consulta falla, no ofertamos a ciegas (evita dobles reservas).
        let externalBusy: BusyInterval[] = [];
        if (await hasGoogleAccount(ctx.business.id)) {
          const busy = await fetchExternalBusy({
            businessId: ctx.business.id,
            timeMin: windowStart,
            timeMax: windowEnd,
            timezone: ctx.business.timezone,
          });
          if (!busy.ok) {
            log.warn({ businessId: ctx.business.id }, "no se pudo consultar FreeBusy de Google Calendar");
            return "No pude verificar la agenda del calendario en este momento. Intenta de nuevo en unos minutos.";
          }
          externalBusy = busy.busy;
        }

        const validation = validateProposedSlot({
          timezone: ctx.business.timezone,
          hours: ctx.hours,
          existing: [...existing.map((a) => ({ startAt: a.startAt, endAt: a.endAt })), ...externalBusy],
          startAt: start,
          durationMinutes: duration,
        });
        if (!validation.ok) return validation.reason;

        await proposeAppointment({
          businessId: ctx.business.id,
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          serviceId: service?.id ?? null,
          startAt: start,
          endAt: end,
        });

        const slot = fmtSlot(start, end, ctx.business.timezone);
        await recordActivity({
          businessId: ctx.business.id,
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          kind: "APPOINTMENT_PROPOSED",
          summary: `Propuesta de cita ${slot}${service ? ` (${service.name})` : ""}`,
          simulated: ctx.isTest || ctx.business.safeMode,
        });
        return `Propuesta creada para ${slot}${service ? ` (${service.name}, ${duration} min)` : ""}. ` +
          "Dile al cliente que confirme en su siguiente mensaje para agendar.";
      },
    },
    {
      name: "confirm_appointment",
      description:
        "Confirma la propuesta de cita pendiente de esta conversación y crea la cita real. " +
        "Úsala SOLO cuando el cliente haya confirmado explícitamente (dijo sí a día, hora y servicio).",
      parameters: confirmArgs,
      handler: async () => {
        const result = await confirmAppointment(ctx.conversationId, ctx.lastUserMessageAt, {
          simulate: ctx.isTest,
        });
        if (!result.ok) return result.reason;
        const appt = await prisma.appointment.findUnique({ where: { id: result.appointmentId } });
        if (!appt) return "Cita confirmada (no se pudo recuperar el detalle).";
        const slot = fmtSlot(appt.startAt, appt.endAt, ctx.business.timezone);
        await recordActivity({
          businessId: ctx.business.id,
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          kind: "APPOINTMENT_CONFIRMED",
          summary: ctx.isTest
            ? `Cita confirmada en simulación ${slot}`
            : `Cita confirmada ${slot}`,
          simulated: ctx.isTest || ctx.business.safeMode,
        });
        return ctx.isTest
          ? `Cita confirmada en simulación para ${slot}. No se escribió en Google Calendar ni se programó recordatorio.`
          : `Cita confirmada para ${slot}.`;
      },
    },
  ];
}
