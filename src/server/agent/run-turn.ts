import { z } from "zod";
import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import { buildSystemPrompt } from "@/server/prompt";
import { chatCompletion, type ToolSpec, type WireMessage } from "@/server/agent/llm";
import { baseTools, type ToolDefinition } from "@/server/tools/registry";
import { detectUrgency } from "@/server/safety/urgency";
import { recordActivity } from "@/server/safety/activity";
import { publishRealtimeEvent } from "@/server/realtime/events";
import { enqueueOutbound } from "@/server/channels/outbound";

const MAX_HISTORY_MESSAGES = 20; // presupuesto de contexto: últimos 20 mensajes
const MAX_TOOL_CALLS = 5; // criterio de aceptación 14

function toToolSpec(t: ToolDefinition): ToolSpec {
  const schema = z.toJSONSchema(t.parameters) as Record<string, unknown>;
  const { $schema: _omit, ...parameters } = schema;
  return { name: t.name, description: t.description, parameters };
}

// Ejecuta un turno de IA sobre una conversación: compone el prompt, llama al
// modelo con herramientas (máx. 5 por turno) y persiste la respuesta. Si la
// conversación no está OPEN o el asistente está apagado, no hace nada. Los
// errores se propagan para que el worker reintente el job.
export async function runTurn(job: {
  businessId: string;
  conversationId: string;
  turnId?: string;
}): Promise<void> {
  const turnId = job.turnId ?? `turn-${job.conversationId}`;
  const turnLog = log.child({ conversationId: job.conversationId, turnId });

  const conversation = await prisma.conversation.findUnique({
    where: { id: job.conversationId },
    include: { contact: true },
  });
  if (!conversation || conversation.status !== "OPEN") {
    turnLog.info({ status: conversation?.status ?? null }, "conversación ausente o no OPEN; se omite turno");
    return;
  }

  // Idempotencia por turno: si el job se reintenta después de persistir la
  // respuesta (caída entre el commit y el cierre del job), no se vuelve a
  // llamar al modelo ni se crea otro mensaje/envío por WhatsApp.
  const turnMessageKey = job.turnId ? `turn:${job.turnId}` : undefined;
  if (turnMessageKey) {
    const alreadyReplied = await prisma.message.findUnique({
      where: {
        conversationId_messageKey: {
          conversationId: conversation.id,
          messageKey: turnMessageKey,
        },
      },
      select: { id: true },
    });
    if (alreadyReplied) {
      turnLog.info("turno ya respondido; se omite el reintento");
      return;
    }
  }

  const business = await prisma.business.findUnique({
    where: { id: job.businessId },
    include: { behavior: true, hours: true, services: true, faqs: true },
  });
  if (!business || !business.assistantOn) {
    turnLog.info({ businessId: job.businessId }, "asistente apagado o negocio ausente; se omite turno");
    return;
  }
  if (!business.behavior) {
    turnLog.info({ businessId: job.businessId }, "sin comportamiento configurado; se omite turno");
    return;
  }

  const history = await prisma.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "desc" },
    take: MAX_HISTORY_MESSAGES,
  });
  history.reverse();

  // Urgencia determinista (criterio 9): si el último mensaje del cliente trae un
  // término de urgencia configurado, se marca NecesitaAtención y se silencia al
  // asistente sin llamar al modelo.
  const lastUser = [...history].reverse().find((m) => m.role === "USER");
  if (
    business.behavior.handoffUrgencia &&
    lastUser &&
    detectUrgency(lastUser.content, business.behavior.urgencyTerms)
  ) {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { status: "NEEDS_ATTENTION" },
    });
    await recordActivity({
      businessId: business.id,
      conversationId: conversation.id,
      contactId: conversation.contactId,
      kind: "URGENCY",
      summary: "Término de urgencia detectado; el asistente se silenció y la conversación espera a una persona.",
      simulated: conversation.isTest,
    });
    await publishRealtimeEvent({
      businessId: business.id,
      type: "conversation.handoff",
      payload: { conversationId: conversation.id, reason: "urgencia" },
    }).catch(() => undefined);
    turnLog.info("urgencia detectada; asistente silenciado");
    return;
  }

  const system = buildSystemPrompt({
    business,
    behavior: business.behavior,
    hours: business.hours,
    services: business.services,
    faqs: business.faqs,
    contact: conversation.contact ?? undefined,
  });

  const messages: WireMessage[] = [
    { role: "system", content: system },
    ...history.flatMap((m): WireMessage[] =>
      m.role === "SYSTEM" ? [] : [{ role: m.role === "USER" ? "user" : "assistant", content: m.content }],
    ),
  ];

  const tools = baseTools({
    business,
    hours: business.hours,
    services: business.services,
    conversationId: conversation.id,
    contactId: conversation.contactId,
    lastUserMessageAt: lastUser?.createdAt ?? null,
    isTest: conversation.isTest,
  });
  const toolSpecs = tools.map(toToolSpec);
  const model = business.aiModel || process.env.AI_MODEL || "deepseek/deepseek-v4.1-flash";

  let executedToolCalls = 0;
  let forcedFinal = false;
  let finalText = "";
  let promptTokens = 0;
  let completionTokens = 0;
  const recordedCalls: Array<{ name: string; arguments: unknown }> = [];
  const recordedResults: Array<{ name: string; result: string }> = [];

  // Bucle de tool calls (criterio 14): el modelo puede pedir herramientas; se
  // ejecutan y se devuelven los resultados hasta que responde con texto.
  for (;;) {
    const res = await chatCompletion({ model, messages, tools: forcedFinal ? [] : toolSpecs });
    if (!res.ok) throw new Error(res.error);
    promptTokens += res.result.promptTokens;
    completionTokens += res.result.completionTokens;

    const calls = res.result.toolCalls;
    if (calls.length === 0) {
      finalText = res.result.text;
      break;
    }
    if (forcedFinal) {
      // El modelo insistió en pedir herramientas después del límite: se cierra
      // con el texto disponible sin ejecutar nada más.
      finalText = res.result.text;
      break;
    }

    messages.push({
      role: "assistant",
      content: res.result.text || null,
      tool_calls: calls.map((c) => ({
        id: c.id,
        type: "function" as const,
        function: { name: c.name, arguments: c.arguments },
      })),
    });

    // Solo se ejecutan las ranuras que quedan. El resto se rechaza, pero se
    // responde cada tool_call para no dejar el historial malformado.
    const remaining = Math.max(0, MAX_TOOL_CALLS - executedToolCalls);
    const allowed = calls.slice(0, remaining);
    const rejected = calls.slice(allowed.length);

    for (const call of allowed) {
      executedToolCalls += 1;
      const tool = tools.find((t) => t.name === call.name);
      let parsedArgs: unknown = {};
      try {
        parsedArgs = JSON.parse(call.arguments || "{}");
      } catch {
        // argumentos inválidos: se devuelve error a la herramienta
      }
      let result: string;
      if (!tool) {
        result = `Herramienta desconocida: ${call.name}`;
      } else {
        try {
          result = await tool.handler(parsedArgs);
        } catch (error) {
          result = `Error de la herramienta: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
      recordedCalls.push({ name: call.name, arguments: parsedArgs });
      recordedResults.push({ name: call.name, result });
      messages.push({ role: "tool", tool_call_id: call.id, content: result });
    }

    for (const call of rejected) {
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: "Límite de 5 herramientas por turno alcanzado; esta llamada no se ejecutó.",
      });
    }

    if (rejected.length > 0) {
      forcedFinal = true;
      messages.push({
        role: "user",
        content: "Has alcanzado el límite de herramientas. Responde ahora sin herramientas.",
      });
    }
  }

  if (!finalText.trim()) {
    turnLog.warn("turno sin texto de respuesta");
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: {
          conversationId: conversation.id,
          role: "ASSISTANT",
          content: finalText,
          messageKey: turnMessageKey,
          toolCalls: recordedCalls.length ? (recordedCalls as unknown as object) : undefined,
          toolResults: recordedResults.length ? (recordedResults as unknown as object) : undefined,
          tokensIn: promptTokens || undefined,
          tokensOut: completionTokens || undefined,
          deliveryStatus: conversation.channel === "WHATSAPP" ? "PENDING" : undefined,
        },
      });

      // La respuesta de WhatsApp sale por la cola con el mensaje ya persistido:
      // si el proceso muere entre ambos pasos, la transacción no deja huérfanos.
      if (conversation.channel === "WHATSAPP") {
        await enqueueOutbound(
          { businessId: business.id, conversationId: conversation.id, messageId: message.id },
          tx,
        );
      }

      await tx.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: new Date() },
      });
    });
  } catch (error) {
    // Carrera con un reintento solapado: el mensaje ya existe, así que el turno
    // se considera completado sin duplicar el envío.
    if (turnMessageKey && isUniqueViolation(error)) {
      turnLog.info("turno ya respondido (carrera); se omite");
      return;
    }
    throw error;
  }

  await publishRealtimeEvent({
    businessId: business.id,
    type: "turn.completed",
    payload: { conversationId: conversation.id, turnId },
  });
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";
}
