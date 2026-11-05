import "server-only";
import { prisma } from "@/lib/db";
import { trimTrailingDots } from "@/lib/format";
import { log } from "@/lib/log";
import { recordActivity } from "@/server/safety/activity";
import { cancelAppointmentEvent } from "@/server/integrations/google/calendar";
import { skipRemindersForContact } from "@/server/agenda";
import type { Prisma } from "@/generated/prisma/client";

// Contactos del negocio y derechos ARCO (propuesta 0004, fase 3). Todas las
// consultas y mutaciones filtran por `businessId`: conocer un id de otro
// negocio no basta para leerlo, exportarlo ni borrarlo.

const listInclude = {
  _count: {
    select: {
      conversations: { where: { isTest: false } },
      appointments: { where: { conversation: { isTest: false } } },
    },
  },
  conversations: {
    where: { isTest: false },
    orderBy: { lastMessageAt: "desc" },
    take: 1,
    select: {
      id: true,
      channel: true,
      status: true,
      lastMessageAt: true,
    },
  },
} satisfies Prisma.ContactInclude;

const detailInclude = {
  business: { select: { id: true, name: true, timezone: true } },
  conversations: {
    where: { isTest: false },
    orderBy: { lastMessageAt: "desc" },
    take: 20,
    select: {
      id: true,
      channel: true,
      status: true,
      lastMessageAt: true,
      lastInboundAt: true,
      _count: { select: { messages: true } },
    },
  },
  appointments: {
    // Las citas del simulador (`isTest`) no forman parte de la ficha ARCO.
    where: { conversation: { isTest: false } },
    orderBy: { startAt: "desc" },
    take: 30,
    include: { service: { select: { id: true, name: true } } },
  },
  activities: {
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, kind: true, summary: true, createdAt: true },
  },
} satisfies Prisma.ContactInclude;

export type ContactListItem = Prisma.ContactGetPayload<{ include: typeof listInclude }>;
export type ContactDetail = Prisma.ContactGetPayload<{ include: typeof detailInclude }>;
export type ContactCounts = { total: number; optedOut: number; withAppointments: number };

export async function listContacts(input: {
  businessId: string;
  search: string;
}): Promise<{ contacts: ContactListItem[]; counts: ContactCounts }> {
  const search = input.search.trim();
  const where: Prisma.ContactWhereInput = { businessId: input.businessId };
  if (search) {
    where.OR = [
      { name: { contains: search, mode: "insensitive" } },
      { phone: { contains: search } },
      { email: { contains: search, mode: "insensitive" } },
    ];
  }

  const [contacts, total, optedOut, withAppointments] = await Promise.all([
    prisma.contact.findMany({
      where,
      include: listInclude,
      orderBy: { updatedAt: "desc" },
      take: 200,
    }),
    prisma.contact.count({ where: { businessId: input.businessId } }),
    prisma.contact.count({ where: { businessId: input.businessId, doNotContact: true } }),
    prisma.contact.count({
      where: {
        businessId: input.businessId,
        appointments: {
          some: { status: "BOOKED", conversation: { isTest: false } },
        },
      },
    }),
  ]);

  return { contacts, counts: { total, optedOut, withAppointments } };
}

export async function getContact(input: {
  businessId: string;
  contactId: string;
}): Promise<ContactDetail | null> {
  return prisma.contact.findFirst({
    where: { id: input.contactId, businessId: input.businessId },
    include: detailInclude,
  });
}

export type ContactMutationResult =
  | { ok: true; message: string }
  | { ok: false; error: string };

export async function updateContact(input: {
  businessId: string;
  contactId: string;
  name: string;
  email: string;
  note: string;
  actorName: string;
}): Promise<ContactMutationResult> {
  const name = input.name.trim();
  const email = input.email.trim();
  const note = input.note.trim();

  if (!name) return { ok: false, error: "El nombre no puede quedar vacío." };
  if (name.length > 120) return { ok: false, error: "El nombre es demasiado largo (máximo 120)." };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "El correo no tiene un formato válido." };
  }
  if (note.length > 2000) {
    return { ok: false, error: "La nota es demasiado larga (máximo 2000 caracteres)." };
  }

  const contact = await prisma.contact.findFirst({
    where: { id: input.contactId, businessId: input.businessId },
    select: { id: true, name: true, email: true, note: true },
  });
  if (!contact) return { ok: false, error: "Contacto no encontrado." };

  const changed: string[] = [];
  if (contact.name !== name) changed.push("nombre");
  if (contact.email !== email) changed.push("correo");
  if (contact.note !== note) changed.push("nota");
  if (changed.length === 0) return { ok: true, message: "Sin cambios que guardar." };

  await prisma.contact.update({
    where: { id: contact.id },
    data: { name, email, note },
  });

  await recordActivity({
    businessId: input.businessId,
    contactId: contact.id,
    kind: "CONTACT_UPDATED",
    summary: `Contacto ${trimTrailingDots(name)} actualizado por ${input.actorName}: ${changed.join(", ")}.`,
  });

  return { ok: true, message: "Datos del contacto actualizados." };
}

export async function setContactOptOut(input: {
  businessId: string;
  contactId: string;
  doNotContact: boolean;
  actorName: string;
}): Promise<ContactMutationResult> {
  const contact = await prisma.contact.findFirst({
    where: { id: input.contactId, businessId: input.businessId },
    select: { id: true, name: true, phone: true, doNotContact: true },
  });
  if (!contact) return { ok: false, error: "Contacto no encontrado." };
  if (contact.doNotContact === input.doNotContact) {
    return { ok: true, message: "La preferencia ya estaba guardada." };
  }

  await prisma.contact.update({
    where: { id: contact.id },
    data: {
      doNotContact: input.doNotContact,
      optedOutAt: input.doNotContact ? new Date() : null,
    },
  });

  let skipped = 0;
  if (input.doNotContact) {
    skipped = await skipRemindersForContact({
      businessId: input.businessId,
      contactId: contact.id,
      reason: "El contacto pidió no ser contactado (oposición ARCO).",
    });
  }

  const label = trimTrailingDots(contact.name || contact.phone || "el contacto");
  await recordActivity({
    businessId: input.businessId,
    contactId: contact.id,
    kind: input.doNotContact ? "CONTACT_OPTED_OUT" : "CONTACT_OPTED_IN",
    summary: input.doNotContact
      ? `Oposición registrada por ${input.actorName} para ${label}` +
        (skipped ? `; ${skipped} recordatorio(s) pendiente(s) cancelado(s).` : ".")
      : `Oposición retirada por ${input.actorName} para ${label}.`,
  });

  return {
    ok: true,
    message: input.doNotContact
      ? "Contacto marcado como “no contactar”; se cancelaron sus recordatorios pendientes."
      : "El contacto vuelve a recibir recordatorios.",
  };
}

export type ContactExport = {
  exportedAt: string;
  business: { id: string; name: string };
  contact: {
    id: string;
    name: string;
    phone: string | null;
    email: string;
    note: string;
    doNotContact: boolean;
    optedOutAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  conversations: Array<{
    id: string;
    channel: string;
    status: string;
    createdAt: string;
    lastMessageAt: string;
    lastInboundAt: string | null;
    messages: Array<{
      id: string;
      role: string;
      content: string;
      deliveryStatus: string | null;
      createdAt: string;
    }>;
  }>;
  appointments: Array<{
    id: string;
    status: string;
    startAt: string;
    endAt: string;
    cancelledAt: string | null;
    cancelReason: string;
    service: string | null;
  }>;
  activity: Array<{ kind: string; summary: string; createdAt: string }>;
};

export async function exportContactData(input: {
  businessId: string;
  contactId: string;
  actorName: string;
}): Promise<{ ok: true; data: ContactExport } | { ok: false; error: string }> {
  const contact = await prisma.contact.findFirst({
    where: { id: input.contactId, businessId: input.businessId },
    include: {
      business: { select: { id: true, name: true } },
      conversations: {
        where: { isTest: false },
        orderBy: { createdAt: "asc" },
        include: {
          messages: {
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              role: true,
              content: true,
              deliveryStatus: true,
              createdAt: true,
            },
          },
        },
      },
      appointments: {
        // La exportación ARCO no incluye citas del simulador.
        where: { conversation: { isTest: false } },
        orderBy: { startAt: "asc" },
        include: { service: { select: { name: true } } },
      },
      activities: {
        orderBy: { createdAt: "asc" },
        select: { kind: true, summary: true, createdAt: true },
      },
    },
  });
  if (!contact) return { ok: false, error: "Contacto no encontrado." };

  const data: ContactExport = {
    exportedAt: new Date().toISOString(),
    business: contact.business,
    contact: {
      id: contact.id,
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      note: contact.note,
      doNotContact: contact.doNotContact,
      optedOutAt: contact.optedOutAt?.toISOString() ?? null,
      createdAt: contact.createdAt.toISOString(),
      updatedAt: contact.updatedAt.toISOString(),
    },
    conversations: contact.conversations.map((conversation) => ({
      id: conversation.id,
      channel: conversation.channel,
      status: conversation.status,
      createdAt: conversation.createdAt.toISOString(),
      lastMessageAt: conversation.lastMessageAt.toISOString(),
      lastInboundAt: conversation.lastInboundAt?.toISOString() ?? null,
      messages: conversation.messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        deliveryStatus: message.deliveryStatus,
        createdAt: message.createdAt.toISOString(),
      })),
    })),
    appointments: contact.appointments.map((appointment) => ({
      id: appointment.id,
      status: appointment.status,
      startAt: appointment.startAt.toISOString(),
      endAt: appointment.endAt.toISOString(),
      cancelledAt: appointment.cancelledAt?.toISOString() ?? null,
      cancelReason: appointment.cancelReason,
      service: appointment.service?.name ?? null,
    })),
    activity: contact.activities.map((activity) => ({
      kind: activity.kind,
      summary: activity.summary,
      createdAt: activity.createdAt.toISOString(),
    })),
  };

  await recordActivity({
    businessId: input.businessId,
    contactId: contact.id,
    kind: "CONTACT_EXPORTED",
    summary:
      `Datos del contacto ${trimTrailingDots(contact.name || contact.phone || contact.id)} exportados por ` +
      `${input.actorName} (acceso/portabilidad ARCO).`,
  });

  return { ok: true, data };
}

export async function deleteContact(input: {
  businessId: string;
  contactId: string;
  actorName: string;
}): Promise<{
  ok: boolean;
  error?: string;
  deleted?: { conversations: number; messages: number; appointments: number };
}> {
  const contact = await prisma.contact.findFirst({
    where: { id: input.contactId, businessId: input.businessId },
    include: { conversations: { select: { id: true, businessId: true } } },
  });
  if (!contact) return { ok: false, error: "Contacto no encontrado." };

  // Un contacto global de una instalación anterior pudo quedar vinculado a
  // conversaciones o citas de más de un negocio. Borrarlo aquí tocaría datos
  // ajenos, así que se bloquea y se pide revisión manual.
  const foreignConversations = contact.conversations.filter(
    (conversation) => conversation.businessId !== input.businessId,
  ).length;
  const [foreignAppointments, foreignDrafts, foreignActivities] = await Promise.all([
    prisma.appointment.count({
      where: { contactId: contact.id, businessId: { not: input.businessId } },
    }),
    prisma.appointmentDraft.count({
      where: { contactId: contact.id, businessId: { not: input.businessId } },
    }),
    prisma.activity.count({
      where: { contactId: contact.id, businessId: { not: input.businessId } },
    }),
  ]);
  if (
    foreignConversations > 0 ||
    foreignAppointments > 0 ||
    foreignDrafts > 0 ||
    foreignActivities > 0
  ) {
    return {
      ok: false,
      error:
        "El contacto tiene datos vinculados a otro negocio; no se puede eliminar desde aquí. Requiere revisión manual.",
    };
  }

  const conversations = contact.conversations.length;
  const messages = await prisma.message.count({
    where: { conversation: { contactId: contact.id, businessId: input.businessId } },
  });
  const appointments = await prisma.appointment.count({
    where: { contactId: contact.id, businessId: input.businessId },
  });

  const scheduled = await prisma.appointment.findMany({
    where: { contactId: contact.id, businessId: input.businessId },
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
  await prisma.conversation.deleteMany({
    where: { contactId: contact.id, businessId: input.businessId },
  });

  // Borrar el contacto (sus citas/propuestas ya cayeron con las conversaciones).
  await prisma.contact.delete({ where: { id: contact.id } });

  const calendarNote = [
    cancelled
      ? `${cancelled} ${cancelled === 1 ? "evento" : "eventos"} de Calendar ${
          cancelled === 1 ? "cancelado" : "cancelados"
        }`
      : "",
    failed
      ? `${failed} ${failed === 1 ? "evento" : "eventos"} no se ${
          failed === 1 ? "pudo" : "pudieron"
        } cancelar`
      : "",
    skipped
      ? `${skipped} ${skipped === 1 ? "evento omitido" : "eventos omitidos"} por modo seguro`
      : "",
  ]
    .filter(Boolean)
    .join(", ");

  await recordActivity({
    businessId: input.businessId,
    kind: "CONTACT_DELETED",
    summary:
      `Contacto "${trimTrailingDots(contact.name || contact.phone || contact.id)}" eliminado por ${input.actorName}: ` +
      `${conversations} ${conversations === 1 ? "conversación" : "conversaciones"}, ` +
      `${messages} ${messages === 1 ? "mensaje" : "mensajes"}, ` +
      `${appointments} ${appointments === 1 ? "cita" : "citas"}` +
      (calendarNote ? `; ${calendarNote}` : "") +
      ".",
  });

  return { ok: true, deleted: { conversations, messages, appointments } };
}
