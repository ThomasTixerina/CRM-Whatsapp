import "server-only";
import { prisma } from "@/lib/db";
import { activeProviderId } from "@/server/channels/provider";
import { enqueueOutbound, whatsappWindowState } from "@/server/channels/outbound";
import { recordActivity } from "@/server/safety/activity";
import { publishRealtimeEvent } from "@/server/realtime/events";
import type { ActivityKind, Prisma } from "@/generated/prisma/client";

// Dominio de la bandeja (propuesta 0002, fase 2). No decide permisos: los
// guards viven en las server actions. Aquí se aplican las invariantes de
// negocio y se publican los eventos de tiempo real.

export const INBOX_FILTERS = ["attention", "open", "mine", "closed"] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];

export function parseInboxFilter(value: unknown): InboxFilter {
  return typeof value === "string" && (INBOX_FILTERS as readonly string[]).includes(value)
    ? (value as InboxFilter)
    : "attention";
}

export function filterWhere(
  businessId: string,
  filter: InboxFilter,
  userId: string,
): Prisma.ConversationWhereInput {
  switch (filter) {
    case "attention":
      return { businessId, isTest: false, status: { in: ["HANDOFF", "NEEDS_ATTENTION"] } };
    case "open":
      return { businessId, isTest: false, status: "OPEN" };
    case "mine":
      return { businessId, isTest: false, takenById: userId, status: { not: "CLOSED" } };
    case "closed":
      return { businessId, isTest: false, status: "CLOSED" };
  }
}

export async function listConversations(input: {
  businessId: string;
  filter: InboxFilter;
  userId: string;
  search?: string;
}) {
  const search = input.search?.trim();
  const where: Prisma.ConversationWhereInput = {
    ...filterWhere(input.businessId, input.filter, input.userId),
    ...(search
      ? {
          contact: {
            is: {
              OR: [
                { name: { contains: search, mode: "insensitive" } },
                { phone: { contains: search } },
              ],
            },
          },
        }
      : {}),
  };

  return prisma.conversation.findMany({
    where,
    orderBy: { lastMessageAt: "desc" },
    take: 50,
    include: {
      contact: true,
      takenBy: { select: { id: true, name: true, email: true } },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          content: true,
          role: true,
          createdAt: true,
          deliveryStatus: true,
        },
      },
    },
  });
}

export async function inboxCounts(businessId: string, userId: string) {
  const [attention, open, mine, closed] = await Promise.all([
    prisma.conversation.count({
      where: { businessId, isTest: false, status: { in: ["HANDOFF", "NEEDS_ATTENTION"] } },
    }),
    prisma.conversation.count({ where: { businessId, isTest: false, status: "OPEN" } }),
    prisma.conversation.count({
      where: { businessId, isTest: false, takenById: userId, status: { not: "CLOSED" } },
    }),
    prisma.conversation.count({ where: { businessId, isTest: false, status: "CLOSED" } }),
  ]);
  return { attention, open, mine, closed };
}

export async function getConversation(input: { businessId: string; conversationId: string }) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, businessId: input.businessId, isTest: false },
    include: {
      contact: true,
      takenBy: { select: { id: true, name: true, email: true } },
      business: {
        select: {
          name: true,
          timezone: true,
          behavior: { select: { assistantName: true } },
        },
      },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 200,
        include: { author: { select: { id: true, name: true, email: true } } },
      },
    },
  });
  if (!conversation) return null;

  // El hilo se pinta de arriba a abajo; la consulta trae los últimos 200.
  return { ...conversation, messages: [...conversation.messages].reverse() };
}

export type InboxConversation = NonNullable<Awaited<ReturnType<typeof getConversation>>>;

async function audit(input: {
  businessId: string;
  conversationId: string;
  contactId: string | null;
  kind: ActivityKind;
  summary: string;
}): Promise<void> {
  await recordActivity(input).catch(() => undefined);
}

async function realtime(
  businessId: string,
  type: string,
  conversationId: string,
): Promise<void> {
  await publishRealtimeEvent({
    businessId,
    type,
    payload: { conversationId },
  }).catch(() => undefined);
}

export async function takeConversation(input: {
  businessId: string;
  conversationId: string;
  userId: string;
  actorName: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, businessId: input.businessId, isTest: false },
    include: { takenBy: { select: { name: true, email: true } } },
  });
  if (!conversation) return { ok: false, error: "Conversación no encontrada." };
  if (conversation.status === "CLOSED") {
    return { ok: false, error: "La conversación está cerrada. Reábrela primero." };
  }
  if (conversation.takenById && conversation.takenById !== input.userId) {
    const who = conversation.takenBy?.name || conversation.takenBy?.email || "otra persona";
    return { ok: false, error: `La conversación la está atendiendo ${who}.` };
  }
  if (conversation.takenById === input.userId && conversation.status !== "OPEN") {
    return { ok: true };
  }

  const now = new Date();
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      status: "HANDOFF",
      takenById: input.userId,
      takenAt: now,
      handoffAt: conversation.handoffAt ?? now,
    },
  });

  await audit({
    businessId: input.businessId,
    conversationId: conversation.id,
    contactId: conversation.contactId,
    kind: "CONVERSATION_TAKEN",
    summary: `${input.actorName} tomó el control de la conversación.`,
  });
  await realtime(input.businessId, "conversation.updated", conversation.id);
  return { ok: true };
}

export async function releaseConversation(input: {
  businessId: string;
  conversationId: string;
  userId: string;
  actorName: string;
  allowOverride?: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, businessId: input.businessId, isTest: false },
  });
  if (!conversation) return { ok: false, error: "Conversación no encontrada." };
  if (conversation.takenById && conversation.takenById !== input.userId && !input.allowOverride) {
    return { ok: false, error: "Solo quien tiene el control puede devolverla al asistente." };
  }

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      status: "OPEN",
      takenById: null,
      takenAt: null,
      handoffAt: null,
      handoffReason: null,
    },
  });

  await audit({
    businessId: input.businessId,
    conversationId: conversation.id,
    contactId: conversation.contactId,
    kind: "CONVERSATION_RELEASED",
    summary: `${input.actorName} devolvió la conversación al asistente.`,
  });
  await realtime(input.businessId, "conversation.updated", conversation.id);
  return { ok: true };
}

export async function closeConversation(input: {
  businessId: string;
  conversationId: string;
  actorName: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, businessId: input.businessId, isTest: false },
  });
  if (!conversation) return { ok: false, error: "Conversación no encontrada." };
  if (conversation.status === "CLOSED") return { ok: true };

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { status: "CLOSED", takenById: null, takenAt: null },
  });

  await audit({
    businessId: input.businessId,
    conversationId: conversation.id,
    contactId: conversation.contactId,
    kind: "CONVERSATION_CLOSED",
    summary: `${input.actorName} cerró la conversación.`,
  });
  await realtime(input.businessId, "conversation.updated", conversation.id);
  return { ok: true };
}

export async function reopenConversation(input: {
  businessId: string;
  conversationId: string;
  actorName: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, businessId: input.businessId, isTest: false },
  });
  if (!conversation) return { ok: false, error: "Conversación no encontrada." };
  if (conversation.status === "OPEN") return { ok: true };

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      status: "OPEN",
      takenById: null,
      takenAt: null,
      handoffAt: null,
      handoffReason: null,
    },
  });

  await audit({
    businessId: input.businessId,
    conversationId: conversation.id,
    contactId: conversation.contactId,
    kind: "CONVERSATION_REOPENED",
    summary: `${input.actorName} reabrió la conversación.`,
  });
  await realtime(input.businessId, "conversation.updated", conversation.id);
  return { ok: true };
}

/** La ventana de 24 h solo aplica a YCloud; Baileys y WEB no la tienen. */
export function conversationWindowState(conversation: {
  channel: "WEB" | "WHATSAPP";
  lastInboundAt: Date | null;
}): "OPEN" | "CLOSED" {
  if (conversation.channel !== "WHATSAPP") return "OPEN";
  if (activeProviderId() === "baileys") return "OPEN";
  return whatsappWindowState(conversation.lastInboundAt);
}

export async function sendHumanReply(input: {
  businessId: string;
  conversationId: string;
  userId: string;
  actorName: string;
  text: string;
}): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const text = input.text.trim();
  if (!text) return { ok: false, error: "Escribe un mensaje antes de enviar." };
  if (text.length > 4000) {
    return { ok: false, error: "El mensaje es demasiado largo (máximo 4000 caracteres)." };
  }

  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, businessId: input.businessId, isTest: false },
    include: { contact: { select: { phone: true } } },
  });
  if (!conversation) return { ok: false, error: "Conversación no encontrada." };
  if (conversation.status === "CLOSED") {
    return { ok: false, error: "La conversación está cerrada. Reábrela para responder." };
  }
  if (conversationWindowState(conversation) === "CLOSED") {
    return {
      ok: false,
      error:
        "La ventana de 24 h está cerrada. El cliente debe escribir primero o hay que usar una plantilla aprobada.",
    };
  }

  const now = new Date();
  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: {
        conversationId: conversation.id,
        role: "HUMAN",
        authorUserId: input.userId,
        content: text,
        deliveryStatus: conversation.channel === "WHATSAPP" ? "PENDING" : undefined,
      },
    });

    await tx.conversation.update({
      where: { id: conversation.id },
      data: {
        status: "HANDOFF",
        takenById: conversation.takenById ?? input.userId,
        takenAt: conversation.takenAt ?? now,
        handoffAt: conversation.handoffAt ?? now,
        lastMessageAt: now,
      },
    });

    if (conversation.channel === "WHATSAPP") {
      await enqueueOutbound(
        {
          businessId: input.businessId,
          conversationId: conversation.id,
          messageId: created.id,
        },
        tx,
      );
    }

    return created;
  });

  await audit({
    businessId: input.businessId,
    conversationId: conversation.id,
    contactId: conversation.contactId,
    kind: "HUMAN_REPLY",
    summary: `${input.actorName} respondió como persona.`,
  });
  await publishRealtimeEvent({
    businessId: input.businessId,
    type: "message.sent",
    payload: { conversationId: conversation.id, messageId: message.id },
  }).catch(() => undefined);

  return { ok: true, messageId: message.id };
}
