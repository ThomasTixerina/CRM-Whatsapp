import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import { recordActivity } from "@/server/safety/activity";
import { cancelAppointmentEvent } from "@/server/integrations/google/calendar";

// Borrado manual de un contacto (criterio 17 / ADR-0006): elimina sus
// conversaciones (y en cascada mensajes, turnos, citas, propuestas y tareas),
// cancela los eventos de Calendar asociados y deja registro en `Activity`. La
// cancelación es best-effort: si Google falla, el borrado local no se detiene
// (la privacidad manda) y el fallo queda en el log y en el resumen.
export async function deleteContact(contactId: string): Promise<{
  ok: boolean;
  error?: string;
  deleted?: { conversations: number; messages: number; appointments: number };
}> {
  const contact = await prisma.contact.findUnique({
    where: { id: contactId },
    include: { conversations: { select: { id: true, businessId: true } } },
  });
  if (!contact) return { ok: false, error: "Contacto no encontrado." };

  const businessId = contact.conversations[0]?.businessId ?? null;
  const conversations = contact.conversations.length;
  const messages = await prisma.message.count({
    where: { conversation: { contactId: contact.id } },
  });
  const appointments = await prisma.appointment.count({ where: { contactId: contact.id } });

  const scheduled = await prisma.appointment.findMany({
    where: { contactId: contact.id },
    select: { id: true, businessId: true, googleEventId: true, iCalUID: true },
  });

  let cancelled = 0;
  let failed = 0;
  let skipped = 0;
  if (scheduled.length) {
    const businessIds = [...new Set(scheduled.map((a) => a.businessId))];
    const businesses = await prisma.business.findMany({
      where: { id: { in: businessIds } },
      select: { id: true, safeMode: true, oauthAccount: { select: { id: true } } },
    });
    const safeModeByBusiness = new Map(businesses.map((b) => [b.id, b.safeMode]));
    const googleConnected = new Set(
      businesses.filter((b) => b.oauthAccount).map((b) => b.id),
    );

    for (const appt of scheduled) {
      const safeMode = safeModeByBusiness.get(appt.businessId);
      if (safeMode === undefined || safeMode) {
        skipped += 1;
        continue;
      }
      // Sin googleEventId solo hay algo que cancelar si la cuenta está
      // conectada; si no, la cita nunca llegó a Calendar.
      if (!appt.googleEventId && !googleConnected.has(appt.businessId)) continue;
      try {
        const result = await cancelAppointmentEvent({
          businessId: appt.businessId,
          googleEventId: appt.googleEventId,
          iCalUID: appt.iCalUID,
        });
        if (!result.ok) {
          failed += 1;
          log.warn(
            { appointmentId: appt.id, businessId: appt.businessId },
            "no se pudo cancelar el evento de Calendar al borrar el contacto",
          );
        } else if (result.cancelled) {
          cancelled += 1;
        }
      } catch (error) {
        failed += 1;
        log.warn(
          { appointmentId: appt.id, businessId: appt.businessId, err: error },
          "error cancelando el evento de Calendar al borrar el contacto",
        );
      }
    }
  }

  // Borrar conversaciones → cascada (mensajes, jobs, drafts, citas, tareas).
  await prisma.conversation.deleteMany({ where: { contactId: contact.id } });

  // Borrar el contacto (sus citas/propuestas ya cayeron con las conversaciones).
  await prisma.contact.delete({ where: { id: contact.id } });

  if (businessId) {
    const calendarNote = [
      cancelled ? `${cancelled} eventos de Calendar cancelados` : "",
      failed ? `${failed} no se pudieron cancelar` : "",
      skipped ? `${skipped} omitidos por modo seguro` : "",
    ]
      .filter(Boolean)
      .join(", ");

    await recordActivity({
      businessId,
      kind: "CONTACT_DELETED",
      summary:
        `Contacto "${contact.name || contact.phone || contact.id}" eliminado: ` +
        `${conversations} conversaciones, ${messages} mensajes, ${appointments} citas` +
        (calendarNote ? `; ${calendarNote}` : "") +
        ".",
    });
  }

  return { ok: true, deleted: { conversations, messages, appointments } };
}
