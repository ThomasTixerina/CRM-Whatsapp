import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { recordActivity } from "@/server/safety/activity";
import { publishRealtimeEvent } from "@/server/realtime/events";
import type { Prisma } from "@/generated/prisma/client";
import { activeProviderId, type OutboundMessage } from "./provider";
import { sendBaileysText } from "./baileys-bridge";
import { sendYCloudMessage, type YCloudDeliveryUpdate } from "./ycloud";

// Entrega saliente de WhatsApp (Fase 4, ADR-0001). El mensaje se persiste
// primero y se encola como `AgentJob` OUTBOUND: el worker lo envía con reintentos
// y deja el estado en `Message.deliveryStatus`. Nunca se envía texto libre fuera
// de la ventana de servicio de 24 h; en ese caso se usa una plantilla aprobada o
// se marca SKIPPED con motivo.

export const MESSAGE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const YCLOUD_INTEGRATION = "ycloud";
export const YCLOUD_API_KEY_NAME = "apiKey";

export type WhatsAppWindowState = "OPEN" | "CLOSED";

// La ventana empieza con el último mensaje entrante y dura 24 h. Sin mensaje
// entrante no hay ventana: el primer contacto debe ser por plantilla.
export function whatsappWindowState(
  lastInboundAt: Date | null | undefined,
  now = new Date(),
): WhatsAppWindowState {
  if (!lastInboundAt) return "CLOSED";
  return now.getTime() - lastInboundAt.getTime() < MESSAGE_WINDOW_MS ? "OPEN" : "CLOSED";
}

export function isE164(value: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(value);
}

// --- Configuración del canal (panel o entorno) ---

export type YCloudConfig = {
  apiKey: string;
  apiKeySource: "panel" | "env";
  from: string;
  reminderTemplate: string;
  reminderTemplateLanguage: string;
  safeMode: boolean;
};

export type YCloudConfigResult =
  | { ok: true; config: YCloudConfig }
  | { ok: false; error: string };

export async function loadYCloudConfig(businessId: string): Promise<YCloudConfigResult> {
  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: {
      whatsappNumber: true,
      reminderTemplate: true,
      reminderTemplateLanguage: true,
      safeMode: true,
    },
  });
  if (!business) return { ok: false, error: "Negocio no encontrado." };

  const secret = await prisma.integrationSecret.findUnique({
    where: {
      businessId_integration_name: {
        businessId,
        integration: YCLOUD_INTEGRATION,
        name: YCLOUD_API_KEY_NAME,
      },
    },
  });

  let apiKey = "";
  let apiKeySource: "panel" | "env" = "env";
  if (secret) {
    try {
      apiKey = decryptSecret(secret.value);
      apiKeySource = "panel";
    } catch {
      return {
        ok: false,
        error:
          "No se pudo descifrar la API key de YCloud (¿cambió ENCRYPTION_KEY?). Vuelve a guardarla en Canales.",
      };
    }
  } else {
    apiKey = (process.env.YCLOUD_API_KEY ?? "").trim();
  }

  const from = business.whatsappNumber.trim();
  if (!from) {
    return { ok: false, error: "Falta el número de WhatsApp del negocio en Canales." };
  }
  if (!isE164(from)) {
    return { ok: false, error: "El número de WhatsApp del negocio debe estar en formato E.164 (+52155…)." };
  }
  if (!apiKey) {
    return {
      ok: false,
      error: "Falta la API key de YCloud en Canales (o YCLOUD_API_KEY en el entorno).",
    };
  }

  return {
    ok: true,
    config: {
      apiKey,
      apiKeySource,
      from,
      reminderTemplate: business.reminderTemplate.trim(),
      reminderTemplateLanguage: business.reminderTemplateLanguage || "es_MX",
      safeMode: business.safeMode,
    },
  };
}

export async function storeYCloudApiKey(businessId: string, apiKey: string): Promise<void> {
  const value = encryptSecret(apiKey.trim());
  await prisma.integrationSecret.upsert({
    where: {
      businessId_integration_name: {
        businessId,
        integration: YCLOUD_INTEGRATION,
        name: YCLOUD_API_KEY_NAME,
      },
    },
    create: {
      businessId,
      integration: YCLOUD_INTEGRATION,
      name: YCLOUD_API_KEY_NAME,
      value,
    },
    update: { value },
  });
}

export async function clearYCloudApiKey(businessId: string): Promise<void> {
  await prisma.integrationSecret.deleteMany({
    where: { businessId, integration: YCLOUD_INTEGRATION, name: YCLOUD_API_KEY_NAME },
  });
}

// Indica de dónde sale la credencial sin descifrarla (para la UI de Canales).
export async function yCloudApiKeySource(
  businessId: string,
): Promise<"panel" | "env" | null> {
  const secret = await prisma.integrationSecret.findUnique({
    where: {
      businessId_integration_name: {
        businessId,
        integration: YCLOUD_INTEGRATION,
        name: YCLOUD_API_KEY_NAME,
      },
    },
    select: { id: true },
  });
  if (secret) return "panel";
  return (process.env.YCLOUD_API_KEY ?? "").trim() ? "env" : null;
}

// --- Cola saliente ---

export type OutboundJobPayload = {
  messageId: string;
  /** Plantilla aprobada para recordatorios cuando la ventana está cerrada. */
  template?: {
    name: string;
    language: string;
    parameters: string[];
  };
};

function readOutboundPayload(value: unknown): OutboundJobPayload | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.messageId !== "string" || !record.messageId) return null;

  const raw = record.template;
  if (!raw || typeof raw !== "object") return { messageId: record.messageId };
  const template = raw as Record<string, unknown>;
  if (
    typeof template.name !== "string" ||
    typeof template.language !== "string" ||
    !Array.isArray(template.parameters) ||
    !template.parameters.every((p) => typeof p === "string")
  ) {
    return { messageId: record.messageId };
  }
  return {
    messageId: record.messageId,
    template: {
      name: template.name,
      language: template.language,
      parameters: template.parameters,
    },
  };
}

// Encola el envío de un `Message` ya persistido. `dedupeKey` evita duplicar el
// job si el turno se reintenta y la transacción que creó mensaje + job se repite.
export async function enqueueOutbound(
  input: { businessId: string; conversationId: string; messageId: string },
  client: Prisma.TransactionClient = prisma,
): Promise<{ id: string }> {
  const job = await client.agentJob.create({
    data: {
      kind: "OUTBOUND",
      businessId: input.businessId,
      conversationId: input.conversationId,
      payload: { messageId: input.messageId } satisfies OutboundJobPayload,
      dedupeKey: `outbound:${input.messageId}`,
      availableAt: new Date(),
    },
  });
  return { id: job.id };
}

// --- Envío ---

async function markSkipped(messageId: string, reason: string): Promise<void> {
  await prisma.message.update({
    where: { id: messageId },
    data: { deliveryStatus: "SKIPPED", sendError: reason },
  });
}

export async function executeOutboundJob(job: {
  id: string;
  businessId: string;
  conversationId: string | null;
  payload: unknown;
}): Promise<void> {
  const payload = readOutboundPayload(job.payload);
  if (!payload) {
    log.warn({ jobId: job.id }, "job OUTBOUND sin messageId; se omite");
    return;
  }

  const message = await prisma.message.findUnique({
    where: { id: payload.messageId },
    include: {
      conversation: {
        select: {
          id: true,
          channel: true,
          lastInboundAt: true,
          contactId: true,
          contact: { select: { name: true, phone: true } },
        },
      },
    },
  });
  if (!message) {
    log.warn({ jobId: job.id, messageId: payload.messageId }, "mensaje saliente no encontrado");
    return;
  }

  // Idempotencia: un reintento del job no reenvía lo ya entregado u omitido.
  if (message.deliveryStatus === "SENT" || message.deliveryStatus === "SKIPPED") return;

  if (message.conversation.channel !== "WHATSAPP") {
    await markSkipped(message.id, "El canal no requiere entrega externa.");
    return;
  }

  const provider = activeProviderId();
  const configResult = provider === "ycloud" ? await loadYCloudConfig(job.businessId) : null;
  if (configResult && !configResult.ok) {
    await prisma.message.update({
      where: { id: message.id },
      data: { deliveryStatus: "FAILED", sendError: configResult.error },
    });
    log.warn({ jobId: job.id, error: configResult.error }, "canal de WhatsApp sin configuración");
    return;
  }
  const config = configResult?.ok ? configResult.config : null;

  // Baileys no tiene modo seguro en su configuración de canal: se lee del
  // negocio, que es la misma bandera que usa el resto de la entrega.
  const safeMode = config
    ? config.safeMode
    : ((await prisma.business.findUnique({
        where: { id: job.businessId },
        select: { safeMode: true },
      }))?.safeMode ?? false);

  if (safeMode) {
    await markSkipped(message.id, "Modo seguro: no se envió a WhatsApp.");
    await recordActivity({
      businessId: job.businessId,
      conversationId: message.conversation.id,
      contactId: message.conversation.contactId,
      kind: "SIMULATED",
      summary: `Mensaje saliente simulado en modo seguro; no se tocó ${provider === "baileys" ? "Baileys" : "YCloud"}.`,
      simulated: true,
    }).catch(() => undefined);
    return;
  }

  const to = message.conversation.contact?.phone ?? "";
  if (!isE164(to)) {
    await prisma.message.update({
      where: { id: message.id },
      data: { deliveryStatus: "FAILED", sendError: "El contacto no tiene un teléfono E.164 válido." },
    });
    return;
  }

  // Baileys no aplica la ventana de 24 h de Meta: es un cliente no oficial y
  // siempre puede escribir texto libre.
  const windowState =
    provider === "ycloud" ? whatsappWindowState(message.conversation.lastInboundAt) : "OPEN";
  const useTemplate =
    provider === "ycloud" && windowState === "CLOSED" && Boolean(payload.template);

  if (windowState === "CLOSED" && !payload.template) {
    await markSkipped(
      message.id,
      "Ventana de 24 h cerrada; se requiere una plantilla aprobada para escribir.",
    );
    await publishRealtimeEvent({
      businessId: job.businessId,
      type: "message.delivery",
      payload: { messageId: message.id, status: "SKIPPED", reason: "window_closed" },
    }).catch(() => undefined);
    return;
  }

  const outbound: OutboundMessage = useTemplate
    ? {
        kind: "template",
        to,
        name: payload.template!.name,
        language: payload.template!.language,
        parameters: payload.template!.parameters,
        externalId: message.id,
      }
    : {
        kind: "text",
        to,
        body: message.content,
        externalId: message.id,
      };

  await prisma.message.update({
    where: { id: message.id },
    data: { outboundAttempts: { increment: 1 } },
  });

  const result =
    provider === "baileys"
      ? await sendBaileysText(to, message.content)
      : await sendYCloudMessage({
          apiKey: config!.apiKey,
          from: config!.from,
          message: outbound,
        });

  if (result.ok) {
    await prisma.message.update({
      where: { id: message.id },
      data: {
        deliveryStatus: "SENT",
        externalId: result.providerMessageId,
        sentAt: new Date(),
        sendError: null,
      },
    });
    await publishRealtimeEvent({
      businessId: job.businessId,
      type: "message.delivery",
      payload: {
        messageId: message.id,
        status: "SENT",
        providerStatus: result.providerStatus,
      },
    }).catch(() => undefined);
    return;
  }

  await prisma.message.update({
    where: { id: message.id },
    data: { deliveryStatus: "FAILED", sendError: result.error },
  });

  if (result.retryable) {
    // El runner devuelve el job a PENDING con backoff; el mensaje queda FAILED
    // hasta que un reintento lo confirme como SENT.
    throw new Error(`${provider === "ycloud" ? "YCloud" : "Baileys"}: ${result.error}`);
  }
}

// --- Estados de entrega (webhook whatsapp.message.updated) ---

export async function applyDeliveryUpdate(update: YCloudDeliveryUpdate): Promise<void> {
  const message = await prisma.message.findFirst({
    where: { externalId: update.providerMessageId },
    select: {
      id: true,
      sentAt: true,
      conversation: { select: { businessId: true } },
    },
  });
  if (!message) return; // mensaje de prueba o envío no registrado

  if (update.status === "SENT") {
    await prisma.message.update({
      where: { id: message.id },
      data: {
        deliveryStatus: "SENT",
        sentAt: message.sentAt ?? new Date(),
        sendError: null,
      },
    });
  } else {
    await prisma.message.update({
      where: { id: message.id },
      data: {
        deliveryStatus: "FAILED",
        sendError: update.error ?? "YCloud reportó un fallo de entrega.",
      },
    });
  }

  await publishRealtimeEvent({
    businessId: message.conversation.businessId,
    type: "message.delivery",
    payload: { messageId: message.id, status: update.status },
  }).catch(() => undefined);
}

// --- Recordatorios ---

export function formatAppointmentMoment(
  startAt: Date,
  timezone: string,
): { date: string; time: string; dateTime: string } {
  const locale = "es-MX";
  const date = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: timezone,
  }).format(startAt);
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: timezone,
  }).format(startAt);
  return { date, time, dateTime: `${date} a las ${time}` };
}

export function buildReminderContent(input: {
  contactName?: string | null;
  serviceName?: string | null;
  startAt: Date;
  timezone: string;
}): string {
  const moment = formatAppointmentMoment(input.startAt, input.timezone);
  const greeting = input.contactName?.trim() ? `Hola ${input.contactName.trim()}` : "Hola";
  const service = input.serviceName?.trim() ? ` de ${input.serviceName.trim()}` : "";
  return `${greeting}, te recordamos tu cita${service} el ${moment.date} a las ${moment.time}. Si necesitas cambiarla, responde a este mensaje.`;
}

// Convención documentada en Canales: {{1}} nombre, {{2}} fecha y hora,
// {{3}} servicio. La plantilla debe declarar esas tres variables de cuerpo.
export function reminderTemplateParameters(input: {
  contactName?: string | null;
  serviceName?: string | null;
  startAt: Date;
  timezone: string;
}): string[] {
  const moment = formatAppointmentMoment(input.startAt, input.timezone);
  return [
    input.contactName?.trim() || "paciente",
    moment.dateTime,
    input.serviceName?.trim() || "tu cita",
  ];
}

export type ReminderResult = { ok: true } | { ok: false; skippedReason: string };

// Crea el mensaje de recordatorio y su job OUTBOUND en una sola transacción.
// Idempotente por `messageKey = reminder:<taskId>`.
export async function deliverReminder(task: {
  id: string;
  businessId: string;
  conversationId: string | null;
  appointmentId: string | null;
}): Promise<ReminderResult> {
  if (!task.conversationId || !task.appointmentId) {
    return { ok: false, skippedReason: "La tarea no tiene conversación o cita asociada." };
  }

  const appointment = await prisma.appointment.findUnique({
    where: { id: task.appointmentId },
    include: {
      contact: { select: { name: true, doNotContact: true } },
      service: { select: { name: true } },
      conversation: { select: { id: true, channel: true, status: true } },
      business: { select: { id: true, timezone: true, reminderTemplate: true, reminderTemplateLanguage: true } },
    },
  });
  if (!appointment) return { ok: false, skippedReason: "La cita del recordatorio ya no existe." };
  if (appointment.contact?.doNotContact) {
    return { ok: false, skippedReason: "El contacto pidió no ser contactado (oposición ARCO)." };
  }
  if (appointment.status !== "BOOKED") {
    return { ok: false, skippedReason: "La cita fue cancelada; no se envía recordatorio." };
  }
  if (appointment.startAt.getTime() <= Date.now()) {
    return { ok: false, skippedReason: "La cita ya pasó; no se envía recordatorio." };
  }
  if (appointment.conversation.channel !== "WHATSAPP") {
    return { ok: false, skippedReason: "La conversación de la cita no es de WhatsApp." };
  }

  const messageKey = `reminder:${task.id}`;
  const existing = await prisma.message.findUnique({
    where: {
      conversationId_messageKey: {
        conversationId: appointment.conversationId,
        messageKey,
      },
    },
    select: { id: true },
  });
  if (existing) return { ok: true };

  const templateName = appointment.business.reminderTemplate.trim();
  const content = buildReminderContent({
    contactName: appointment.contact?.name,
    serviceName: appointment.service?.name,
    startAt: appointment.startAt,
    timezone: appointment.business.timezone,
  });

  try {
    await prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: {
          conversationId: appointment.conversationId,
          messageKey,
          role: "ASSISTANT",
          content,
          deliveryStatus: "PENDING",
          templateName: templateName || null,
        },
      });

      await tx.agentJob.create({
        data: {
          kind: "OUTBOUND",
          businessId: task.businessId,
          conversationId: appointment.conversationId,
          dedupeKey: `outbound:${message.id}`,
          availableAt: new Date(),
          payload: {
            messageId: message.id,
            ...(templateName
              ? {
                  template: {
                    name: templateName,
                    language: appointment.business.reminderTemplateLanguage || "es_MX",
                    parameters: reminderTemplateParameters({
                      contactName: appointment.contact?.name,
                      serviceName: appointment.service?.name,
                      startAt: appointment.startAt,
                      timezone: appointment.business.timezone,
                    }),
                  },
                }
              : {}),
          } satisfies OutboundJobPayload,
        },
      });

      await tx.conversation.update({
        where: { id: appointment.conversationId },
        data: { lastMessageAt: new Date() },
      });
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: true }; // carrera con otro worker
    throw error;
  }

  log.info({ taskId: task.id, appointmentId: task.appointmentId }, "recordatorio encolado");
  return { ok: true };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";
}

// --- Prueba desde Canales ---

export async function sendTestWhatsApp(input: {
  businessId: string;
  to: string;
  text: string;
}): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  // El socket vive en el worker; el panel no puede enviar por Baileys. La
  // prueba real es escribirle al número conectado desde otro teléfono.
  if (activeProviderId() === "baileys") {
    return {
      ok: false,
      error:
        "Con el canal Baileys, la prueba se hace escribiendo al número conectado desde otro teléfono.",
    };
  }

  const configResult = await loadYCloudConfig(input.businessId);
  if (!configResult.ok) return configResult;
  const config = configResult.config;

  if (!isE164(input.to)) {
    return { ok: false, error: "El destinatario debe estar en formato E.164 (+52155…)." };
  }
  if (config.safeMode) {
    return { ok: false, error: "Modo seguro activo: la prueba no se envió a YCloud." };
  }

  const contact = await prisma.contact.findFirst({
    where: { businessId: input.businessId, phone: input.to },
    select: { id: true, doNotContact: true },
  });
  if (contact?.doNotContact) {
    return {
      ok: false,
      error: "El contacto pidió no ser contactado. La prueba no se envió.",
    };
  }
  const conversation = contact
    ? await prisma.conversation.findFirst({
        where: { businessId: input.businessId, contactId: contact.id, channel: "WHATSAPP" },
        orderBy: { lastMessageAt: "desc" },
        select: { lastInboundAt: true },
      })
    : null;
  const windowState = whatsappWindowState(conversation?.lastInboundAt ?? null);

  if (windowState === "OPEN") {
    const result = await sendYCloudMessage({
      apiKey: config.apiKey,
      from: config.from,
      message: {
        kind: "text",
        to: input.to,
        body: input.text,
        externalId: `test-${Date.now()}`,
      },
    });
    return result.ok
      ? { ok: true, message: "Mensaje de prueba enviado por YCloud." }
      : { ok: false, error: result.error };
  }

  if (!config.reminderTemplate) {
    return {
      ok: false,
      error:
        "La ventana de 24 h está cerrada. Guarda una plantilla de recordatorio aprobada para enviar la prueba.",
    };
  }

  const result = await sendYCloudMessage({
    apiKey: config.apiKey,
    from: config.from,
    message: {
      kind: "template",
      to: input.to,
      name: config.reminderTemplate,
      language: config.reminderTemplateLanguage,
      parameters: ["Cliente de prueba", "fecha de prueba", "servicio de prueba"],
      externalId: `test-${Date.now()}`,
    },
  });
  return result.ok
    ? { ok: true, message: "Plantilla de prueba enviada por YCloud." }
    : { ok: false, error: result.error };
}
