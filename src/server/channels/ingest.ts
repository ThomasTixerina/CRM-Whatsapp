import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import { enqueueTurn } from "@/server/agent/queue";
import { publishRealtimeEvent } from "@/server/realtime/events";
import type { NormalizedInbound } from "./provider";

// Ingesta compartida de un mensaje entrante ya normalizado. Es idempotente por
// `messageKey`: si el mensaje ya existe (redelivery del proveedor), no se crea
// otro `Message` ni otro turno (criterio de aceptación 4). Una instalación
// tiene un único negocio (condición fija), así que se enruta a él.

export async function ingestInboundMessage(
  input: NormalizedInbound,
): Promise<{ ok: boolean; deduped?: boolean }> {
  const business = await prisma.business.findFirst({ orderBy: { createdAt: "asc" } });
  if (!business) {
    log.warn({ fromPhone: input.fromPhone }, "mensaje entrante sin negocio configurado");
    return { ok: false };
  }

  const contact = await prisma.contact.upsert({
    where: { businessId_phone: { businessId: business.id, phone: input.fromPhone } },
    create: { businessId: business.id, phone: input.fromPhone, name: input.contactName ?? "" },
    update: input.contactName ? { name: input.contactName } : {},
  });

  let conversation = await prisma.conversation.findFirst({
    where: { businessId: business.id, contactId: contact.id, channel: "WHATSAPP", status: "OPEN" },
    orderBy: { lastMessageAt: "desc" },
  });
  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: { businessId: business.id, contactId: contact.id, channel: "WHATSAPP" },
    });
  }

  const existing = await prisma.message.findUnique({
    where: {
      conversationId_messageKey: { conversationId: conversation.id, messageKey: input.messageKey },
    },
  });
  if (existing) {
    return { ok: true, deduped: true };
  }

  // La restricción única `(conversationId, messageKey)` es el respaldo atómico
  // ante redelivery concurrente; un duplicado en carrera lanza P2002.
  await prisma.message.create({
    data: {
      conversationId: conversation.id,
      messageKey: input.messageKey,
      role: "USER",
      content: input.text,
    },
  });

  const now = new Date();
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { lastMessageAt: now, lastInboundAt: now },
  });

  await enqueueTurn({ businessId: business.id, conversationId: conversation.id });

  await publishRealtimeEvent({
    businessId: business.id,
    type: "message.received",
    payload: { conversationId: conversation.id, channel: "WHATSAPP" },
  });

  return { ok: true };
}

// Ingesta del widget de chat web (canal WEB). El cliente es anónimo; la
// continuidad se guarda con un `sessionId` en `meta`. No hay messageKey
// (el dedup por redelivery no aplica a un POST directo).
export async function ingestWebMessage(input: {
  businessId: string;
  text: string;
  sessionId?: string;
}): Promise<{ ok: boolean }> {
  let conversation = input.sessionId
    ? await prisma.conversation.findFirst({
        where: {
          businessId: input.businessId,
          channel: "WEB",
          status: "OPEN",
          meta: { path: ["sessionId"], equals: input.sessionId },
        },
        orderBy: { lastMessageAt: "desc" },
      })
    : null;

  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: {
        businessId: input.businessId,
        channel: "WEB",
        meta: input.sessionId ? { sessionId: input.sessionId } : undefined,
      },
    });
  }

  await prisma.message.create({
    data: { conversationId: conversation.id, role: "USER", content: input.text },
  });

  const now = new Date();
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: { lastMessageAt: now, lastInboundAt: now },
  });

  await enqueueTurn({ businessId: input.businessId, conversationId: conversation.id });

  return { ok: true };
}
