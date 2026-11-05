import "server-only";
import { prisma } from "@/lib/db";
import { runTurn } from "@/server/agent/run-turn";
import type {
  Conversation,
  ConversationStatus,
  MessageRole,
} from "@/generated/prisma/client";

// Simulador de Probar (propuesta 0003). Usa el mismo motor y prompt que el
// asistente real, pero la conversación queda marcada como `isTest`: no aparece
// en la bandeja, no envía WhatsApp y las herramientas no escriben en Calendar.

const OWNER_KEY = "probarOwnerId";

export type TestMessageDTO = {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  toolCalls: unknown;
};

export function toTestMessage(message: {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: Date;
  toolCalls: unknown;
}): TestMessageDTO {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    createdAt: message.createdAt.toISOString(),
    toolCalls: message.toolCalls,
  };
}

export async function getOrCreateTestConversation(input: {
  businessId: string;
  userId: string;
}): Promise<Conversation> {
  const existing = await prisma.conversation.findFirst({
    where: {
      businessId: input.businessId,
      isTest: true,
      meta: { path: [OWNER_KEY], equals: input.userId },
    },
    orderBy: { createdAt: "desc" },
  });
  if (existing) return existing;

  return prisma.conversation.create({
    data: {
      businessId: input.businessId,
      channel: "WEB",
      isTest: true,
      meta: { [OWNER_KEY]: input.userId, kind: "probar" },
    },
  });
}

export async function resetTestConversation(input: {
  businessId: string;
  userId: string;
}): Promise<Conversation> {
  const existing = await prisma.conversation.findFirst({
    where: {
      businessId: input.businessId,
      isTest: true,
      meta: { path: [OWNER_KEY], equals: input.userId },
    },
    orderBy: { createdAt: "desc" },
  });
  if (existing) {
    // La conversación arrastra mensajes, drafts, citas y jobs; Activity no
    // tiene cascada, así que se limpia antes.
    await prisma.activity.deleteMany({ where: { conversationId: existing.id } });
    await prisma.conversation.delete({ where: { id: existing.id } });
  }
  return getOrCreateTestConversation(input);
}

export async function listTestMessages(conversationId: string) {
  const messages = await prisma.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return messages.reverse();
}

export async function sendTestMessage(input: {
  businessId: string;
  userId: string;
  text: string;
}): Promise<
  | { ok: true; messages: TestMessageDTO[]; status: ConversationStatus }
  | { ok: false; error: string }
> {
  const text = input.text.trim();
  if (!text) return { ok: false, error: "Escribe un mensaje antes de enviar." };
  if (text.length > 2000) {
    return { ok: false, error: "El mensaje es demasiado largo (máximo 2000 caracteres)." };
  }

  const business = await prisma.business.findUnique({
    where: { id: input.businessId },
    select: { assistantOn: true, behavior: { select: { id: true } } },
  });
  if (!business) return { ok: false, error: "Negocio no encontrado." };
  if (!business.assistantOn) {
    return { ok: false, error: "El asistente está apagado. Enciéndelo en Resumen para probarlo." };
  }
  if (!business.behavior) {
    return {
      ok: false,
      error: "Falta configurar el comportamiento del asistente. Hazlo en Comportamiento.",
    };
  }

  const conversation = await getOrCreateTestConversation(input);
  if (conversation.status !== "OPEN") {
    return {
      ok: false,
      error:
        "El asistente pasó esta prueba a una persona. Pulsa «Nueva conversación» para seguir probando.",
    };
  }

  const now = new Date();
  const userMessage = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: { conversationId: conversation.id, role: "USER", content: text },
    });
    await tx.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: now, lastInboundAt: now },
    });
    return created;
  });

  await runTurn({ businessId: input.businessId, conversationId: conversation.id });

  const [messages, updated] = await Promise.all([
    prisma.message.findMany({
      where: { conversationId: conversation.id, createdAt: { gte: userMessage.createdAt } },
      orderBy: { createdAt: "asc" },
      take: 10,
    }),
    prisma.conversation.findUnique({
      where: { id: conversation.id },
      select: { status: true },
    }),
  ]);

  return {
    ok: true,
    messages: messages.map(toTestMessage),
    status: updated?.status ?? conversation.status,
  };
}
