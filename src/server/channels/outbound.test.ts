import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyDeliveryUpdate,
  buildReminderContent,
  deliverReminder,
  executeOutboundJob,
  formatAppointmentMoment,
  isE164,
  reminderTemplateParameters,
  sendTestWhatsApp,
  whatsappWindowState,
} from "./outbound";

const mocks = vi.hoisted(() => ({
  businessFindUnique: vi.fn(),
  integrationSecretFindUnique: vi.fn(),
  messageFindUnique: vi.fn(),
  messageFindFirst: vi.fn(),
  messageUpdate: vi.fn(),
  messageCreate: vi.fn(),
  agentJobCreate: vi.fn(),
  conversationFindFirst: vi.fn(),
  conversationUpdate: vi.fn(),
  appointmentFindUnique: vi.fn(),
  contactFindUnique: vi.fn(),
  contactFindFirst: vi.fn(),
  transaction: vi.fn(),
  sendYCloudMessage: vi.fn(),
  sendBaileysText: vi.fn(),
  recordActivity: vi.fn(),
  publishRealtimeEvent: vi.fn(),
}));

vi.mock("@/lib/prisma-client", () => {
  const tx = {
    message: { create: mocks.messageCreate },
    agentJob: { create: mocks.agentJobCreate },
    conversation: { update: mocks.conversationUpdate },
  };
  const prisma = {
    business: { findUnique: mocks.businessFindUnique },
    integrationSecret: { findUnique: mocks.integrationSecretFindUnique },
    message: {
      findUnique: mocks.messageFindUnique,
      findFirst: mocks.messageFindFirst,
      update: mocks.messageUpdate,
      create: mocks.messageCreate,
    },
    agentJob: { create: mocks.agentJobCreate },
    conversation: {
      findFirst: mocks.conversationFindFirst,
      update: mocks.conversationUpdate,
    },
    appointment: { findUnique: mocks.appointmentFindUnique },
    contact: { findUnique: mocks.contactFindUnique, findFirst: mocks.contactFindFirst },
    $transaction: (fn: (client: unknown) => Promise<unknown>) => mocks.transaction(fn, tx),
  };
  return { prisma };
});

vi.mock("./ycloud", () => ({ sendYCloudMessage: mocks.sendYCloudMessage }));
vi.mock("./baileys-bridge", () => ({ sendBaileysText: mocks.sendBaileysText }));
vi.mock("@/server/safety/activity", () => ({ recordActivity: mocks.recordActivity }));
vi.mock("@/server/realtime/events", () => ({
  publishRealtimeEvent: mocks.publishRealtimeEvent,
}));

function business(overrides: Record<string, unknown> = {}) {
  return {
    whatsappNumber: "+5215500000000",
    reminderTemplate: "recordatorio_cita",
    reminderTemplateLanguage: "es_MX",
    safeMode: false,
    ...overrides,
  };
}

function outboundMessage(overrides: Record<string, unknown> = {}) {
  return {
    id: "msg_1",
    content: "Hola, ¿en qué te ayudo?",
    deliveryStatus: "PENDING",
    templateName: null,
    conversation: {
      id: "conv_1",
      channel: "WHATSAPP",
      lastInboundAt: new Date(),
      contactId: "contact_1",
      contact: { name: "Paco", phone: "+5215511111111" },
    },
    ...overrides,
  };
}

const job = {
  id: "job_1",
  businessId: "biz_1",
  conversationId: "conv_1",
  payload: { messageId: "msg_1" },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("YCLOUD_API_KEY", "env_key");
  mocks.businessFindUnique.mockResolvedValue(business());
  mocks.integrationSecretFindUnique.mockResolvedValue(null);
  mocks.messageFindUnique.mockResolvedValue(outboundMessage());
  mocks.messageFindFirst.mockResolvedValue(null);
  mocks.messageUpdate.mockResolvedValue({});
  mocks.messageCreate.mockResolvedValue({ id: "msg_reminder" });
  mocks.agentJobCreate.mockResolvedValue({ id: "job_reminder" });
  mocks.conversationUpdate.mockResolvedValue({});
  mocks.contactFindUnique.mockResolvedValue(null);
  mocks.contactFindFirst.mockResolvedValue(null);
  mocks.conversationFindFirst.mockResolvedValue(null);
  mocks.transaction.mockImplementation(
    async (fn: (client: unknown) => Promise<unknown>, tx: unknown) => fn(tx),
  );
  mocks.sendYCloudMessage.mockResolvedValue({
    ok: true,
    providerMessageId: "yc_msg_1",
    providerStatus: "accepted",
  });
  mocks.recordActivity.mockResolvedValue(undefined);
  mocks.publishRealtimeEvent.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("ventana de 24 h", () => {
  it("está abierta solo dentro de las 24 h del último entrante", () => {
    const now = new Date("2026-11-01T12:00:00Z");
    expect(whatsappWindowState(new Date("2026-11-01T11:00:00Z"), now)).toBe("OPEN");
    expect(whatsappWindowState(new Date("2026-10-31T11:00:00Z"), now)).toBe("CLOSED");
    expect(whatsappWindowState(null, now)).toBe("CLOSED");
  });

  it("valida E.164", () => {
    expect(isE164("+5215512345678")).toBe(true);
    expect(isE164("5215512345678")).toBe(false);
    expect(isE164("+52 155 1234")).toBe(false);
  });
});

describe("executeOutboundJob", () => {
  it("envía texto libre cuando la ventana está abierta", async () => {
    await executeOutboundJob(job);

    expect(mocks.sendYCloudMessage).toHaveBeenCalledWith({
      apiKey: "env_key",
      from: "+5215500000000",
      message: {
        kind: "text",
        to: "+5215511111111",
        body: "Hola, ¿en qué te ayudo?",
        externalId: "msg_1",
      },
    });
    expect(mocks.messageUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deliveryStatus: "SENT",
          externalId: "yc_msg_1",
        }),
      }),
    );
  });

  it("nunca envía libre fuera de la ventana: marca SKIPPED", async () => {
    mocks.messageFindUnique.mockResolvedValue(
      outboundMessage({
        conversation: {
          id: "conv_1",
          channel: "WHATSAPP",
          lastInboundAt: new Date(Date.now() - 25 * 3600 * 1000),
          contactId: "contact_1",
          contact: { name: "Paco", phone: "+5215511111111" },
        },
      }),
    );

    await executeOutboundJob(job);

    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
    expect(mocks.messageUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deliveryStatus: "SKIPPED",
          sendError: expect.stringContaining("Ventana de 24 h"),
        }),
      }),
    );
  });

  it("usa la plantilla del payload cuando la ventana está cerrada", async () => {
    mocks.messageFindUnique.mockResolvedValue(
      outboundMessage({
        templateName: "recordatorio_cita",
        conversation: {
          id: "conv_1",
          channel: "WHATSAPP",
          lastInboundAt: new Date(Date.now() - 25 * 3600 * 1000),
          contactId: "contact_1",
          contact: { name: "Paco", phone: "+5215511111111" },
        },
      }),
    );

    await executeOutboundJob({
      ...job,
      payload: {
        messageId: "msg_1",
        template: {
          name: "recordatorio_cita",
          language: "es_MX",
          parameters: ["Paco", "lunes 2 de noviembre a las 10:00", "Limpieza"],
        },
      },
    });

    expect(mocks.sendYCloudMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        message: {
          kind: "template",
          to: "+5215511111111",
          name: "recordatorio_cita",
          language: "es_MX",
          parameters: ["Paco", "lunes 2 de noviembre a las 10:00", "Limpieza"],
          externalId: "msg_1",
        },
      }),
    );
  });

  it("prefiere texto si la ventana está abierta aunque haya plantilla", async () => {
    mocks.messageFindUnique.mockResolvedValue(outboundMessage({ templateName: "recordatorio_cita" }));

    await executeOutboundJob({
      ...job,
      payload: {
        messageId: "msg_1",
        template: { name: "recordatorio_cita", language: "es_MX", parameters: ["a", "b", "c"] },
      },
    });

    expect(mocks.sendYCloudMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({ kind: "text" }),
      }),
    );
  });

  it("en modo seguro no toca YCloud y deja actividad simulada", async () => {
    mocks.businessFindUnique.mockResolvedValue(business({ safeMode: true }));

    await executeOutboundJob(job);

    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
    expect(mocks.messageUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deliveryStatus: "SKIPPED" }),
      }),
    );
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "SIMULATED", simulated: true }),
    );
  });

  it("deja FAILED y relanza el job ante un error reintentable", async () => {
    mocks.sendYCloudMessage.mockResolvedValue({
      ok: false,
      error: "YCloud respondió 503.",
      retryable: true,
    });

    await expect(executeOutboundJob(job)).rejects.toThrow("YCloud respondió 503.");

    expect(mocks.messageUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deliveryStatus: "FAILED" }),
      }),
    );
  });

  it("no relanza ante un error definitivo", async () => {
    mocks.sendYCloudMessage.mockResolvedValue({
      ok: false,
      error: "número inválido",
      retryable: false,
    });

    await expect(executeOutboundJob(job)).resolves.toBeUndefined();

    expect(mocks.messageUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deliveryStatus: "FAILED", sendError: "número inválido" }),
      }),
    );
  });

  it("no reenvía un mensaje ya entregado", async () => {
    mocks.messageFindUnique.mockResolvedValue(outboundMessage({ deliveryStatus: "SENT" }));

    await executeOutboundJob(job);

    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
    expect(mocks.messageUpdate).not.toHaveBeenCalled();
  });

  it("falla con motivo claro si falta el número del negocio", async () => {
    mocks.businessFindUnique.mockResolvedValue(business({ whatsappNumber: "" }));

    await executeOutboundJob(job);

    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
    expect(mocks.messageUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deliveryStatus: "FAILED",
          sendError: expect.stringContaining("número de WhatsApp"),
        }),
      }),
    );
  });
});

describe("recordatorios", () => {
  const startAt = new Date("2026-11-02T16:00:00Z");

  it("compone el texto con la zona del negocio", () => {
    const content = buildReminderContent({
      contactName: "Paco",
      serviceName: "Limpieza",
      startAt,
      timezone: "America/Mexico_City",
    });
    expect(content).toContain("Hola Paco");
    expect(content).toContain("Limpieza");
    expect(content).toContain("10:00");
  });

  it("genera los tres parámetros de la plantilla en orden", () => {
    const params = reminderTemplateParameters({
      contactName: "",
      serviceName: "",
      startAt,
      timezone: "America/Mexico_City",
    });
    expect(params).toHaveLength(3);
    expect(params[0]).toBe("paciente");
    expect(params[2]).toBe("tu cita");
    expect(params[1]).toContain("10:00");
  });

  it("formatea fecha y hora legibles", () => {
    const moment = formatAppointmentMoment(startAt, "America/Mexico_City");
    expect(moment.date).toContain("noviembre");
    expect(moment.time).toBe("10:00");
    expect(moment.dateTime).toContain("a las 10:00");
  });
});

describe("deliverReminder", () => {
  const future = new Date(Date.now() + 48 * 3600 * 1000);

  function appointment(overrides: Record<string, unknown> = {}) {
    return {
      id: "appt_1",
      status: "BOOKED",
      startAt: future,
      conversationId: "conv_1",
      contact: { name: "Paco" },
      service: { name: "Limpieza" },
      conversation: { id: "conv_1", channel: "WHATSAPP", status: "OPEN" },
      business: {
        id: "biz_1",
        timezone: "America/Mexico_City",
        reminderTemplate: "recordatorio_cita",
        reminderTemplateLanguage: "es_MX",
      },
      ...overrides,
    };
  }

  const task = {
    id: "task_1",
    businessId: "biz_1",
    conversationId: "conv_1",
    appointmentId: "appt_1",
  };

  function noExistingReminder() {
    // `deliverReminder` consulta el mensaje por messageKey antes de crear.
    mocks.messageFindUnique.mockResolvedValue(null);
  }

  it("crea el mensaje y el job OUTBOUND con los parámetros de plantilla", async () => {
    mocks.appointmentFindUnique.mockResolvedValue(appointment());
    noExistingReminder();

    const result = await deliverReminder(task);

    expect(result).toEqual({ ok: true });
    expect(mocks.messageCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        conversationId: "conv_1",
        messageKey: "reminder:task_1",
        role: "ASSISTANT",
        deliveryStatus: "PENDING",
        templateName: "recordatorio_cita",
      }),
    });

    const jobData = mocks.agentJobCreate.mock.calls[0][0].data;
    expect(jobData).toEqual(
      expect.objectContaining({
        kind: "OUTBOUND",
        businessId: "biz_1",
        conversationId: "conv_1",
        dedupeKey: "outbound:msg_reminder",
        payload: {
          messageId: "msg_reminder",
          template: {
            name: "recordatorio_cita",
            language: "es_MX",
            parameters: ["Paco", expect.stringMatching(/a las \d{2}:\d{2}/), "Limpieza"],
          },
        },
      }),
    );
    expect(mocks.conversationUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "conv_1" } }),
    );
  });

  it("no envía recordatorio de una cita cancelada", async () => {
    mocks.appointmentFindUnique.mockResolvedValue(appointment({ status: "CANCELLED" }));

    const result = await deliverReminder(task);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.skippedReason).toContain("cancelada");
    expect(mocks.messageCreate).not.toHaveBeenCalled();
    expect(mocks.agentJobCreate).not.toHaveBeenCalled();
  });

  it("no envía recordatorio si el contacto tiene oposición ARCO", async () => {
    mocks.appointmentFindUnique.mockResolvedValue(
      appointment({ contact: { name: "Paco", doNotContact: true } }),
    );

    const result = await deliverReminder(task);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.skippedReason).toContain("no ser contactado");
    expect(mocks.messageCreate).not.toHaveBeenCalled();
    expect(mocks.agentJobCreate).not.toHaveBeenCalled();
  });

  it("omite el recordatorio si la cita ya pasó", async () => {
    mocks.appointmentFindUnique.mockResolvedValue(
      appointment({ startAt: new Date(Date.now() - 3600 * 1000) }),
    );

    const result = await deliverReminder(task);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.skippedReason).toContain("ya pasó");
    expect(mocks.messageCreate).not.toHaveBeenCalled();
  });

  it("es idempotente si el mensaje del recordatorio ya existe", async () => {
    mocks.appointmentFindUnique.mockResolvedValue(appointment());
    mocks.messageFindUnique.mockResolvedValue({ id: "msg_existing" });

    const result = await deliverReminder(task);

    expect(result).toEqual({ ok: true });
    expect(mocks.messageCreate).not.toHaveBeenCalled();
    expect(mocks.agentJobCreate).not.toHaveBeenCalled();
  });

  it("sin plantilla configurada encola solo el texto", async () => {
    mocks.appointmentFindUnique.mockResolvedValue(
      appointment({
        business: {
          id: "biz_1",
          timezone: "America/Mexico_City",
          reminderTemplate: "",
          reminderTemplateLanguage: "es_MX",
        },
      }),
    );
    noExistingReminder();

    await deliverReminder(task);

    const jobData = mocks.agentJobCreate.mock.calls[0][0].data;
    expect(jobData.payload).toEqual({ messageId: "msg_reminder" });
  });

  it("omite la tarea si no tiene cita o conversación", async () => {
    const result = await deliverReminder({ ...task, appointmentId: null });

    expect(result.ok).toBe(false);
    expect(mocks.appointmentFindUnique).not.toHaveBeenCalled();
  });
});

describe("applyDeliveryUpdate", () => {
  it("marca SENT y conserva el primer sentAt", async () => {
    const sentAt = new Date("2026-11-01T10:00:00Z");
    mocks.messageFindFirst.mockResolvedValue({
      id: "msg_1",
      sentAt,
      conversation: { businessId: "biz_1" },
    });

    await applyDeliveryUpdate({ providerMessageId: "yc_msg_1", status: "SENT" });

    expect(mocks.messageUpdate).toHaveBeenCalledWith({
      where: { id: "msg_1" },
      data: { deliveryStatus: "SENT", sentAt, sendError: null },
    });
    expect(mocks.publishRealtimeEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        businessId: "biz_1",
        type: "message.delivery",
        payload: { messageId: "msg_1", status: "SENT" },
      }),
    );
  });

  it("marca FAILED con el motivo reportado", async () => {
    mocks.messageFindFirst.mockResolvedValue({
      id: "msg_1",
      sentAt: null,
      conversation: { businessId: "biz_1" },
    });

    await applyDeliveryUpdate({
      providerMessageId: "yc_msg_1",
      status: "FAILED",
      error: "131026 · Undeliverable",
    });

    expect(mocks.messageUpdate).toHaveBeenCalledWith({
      where: { id: "msg_1" },
      data: { deliveryStatus: "FAILED", sendError: "131026 · Undeliverable" },
    });
  });

  it("ignora estados de mensajes que no son nuestros (pruebas)", async () => {
    mocks.messageFindFirst.mockResolvedValue(null);

    await applyDeliveryUpdate({ providerMessageId: "test-123", status: "SENT" });

    expect(mocks.messageUpdate).not.toHaveBeenCalled();
    expect(mocks.publishRealtimeEvent).not.toHaveBeenCalled();
  });
});

describe("sendTestWhatsApp", () => {
  const input = { businessId: "biz_1", to: "+5215511111111", text: "Hola" };

  it("envía texto libre si la ventana está abierta", async () => {
    mocks.contactFindFirst.mockResolvedValue({ id: "contact_1", doNotContact: false });
    mocks.conversationFindFirst.mockResolvedValue({ lastInboundAt: new Date() });

    const result = await sendTestWhatsApp(input);

    expect(result).toEqual({ ok: true, message: "Mensaje de prueba enviado por YCloud." });
    expect(mocks.sendYCloudMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKey: "env_key",
        from: "+5215500000000",
        message: expect.objectContaining({
          kind: "text",
          to: "+5215511111111",
          body: "Hola",
        }),
      }),
    );
  });

  it("no envía pruebas a un contacto con oposición ARCO", async () => {
    mocks.contactFindFirst.mockResolvedValue({ id: "contact_1", doNotContact: true });

    const result = await sendTestWhatsApp(input);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("no ser contactado");
    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
  });

  it("se niega a enviar libre si la ventana está cerrada y no hay plantilla", async () => {
    mocks.businessFindUnique.mockResolvedValue(business({ reminderTemplate: "" }));

    const result = await sendTestWhatsApp(input);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("ventana de 24 h");
    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
  });

  it("usa la plantilla configurada si la ventana está cerrada", async () => {
    const result = await sendTestWhatsApp(input);

    expect(result).toEqual({ ok: true, message: "Plantilla de prueba enviada por YCloud." });
    expect(mocks.sendYCloudMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({
          kind: "template",
          name: "recordatorio_cita",
          language: "es_MX",
          parameters: ["Cliente de prueba", "fecha de prueba", "servicio de prueba"],
        }),
      }),
    );
  });

  it("no envía nada en modo seguro", async () => {
    mocks.businessFindUnique.mockResolvedValue(business({ safeMode: true }));

    const result = await sendTestWhatsApp(input);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Modo seguro");
    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
  });

  it("valida el destinatario y la configuración del canal", async () => {
    const invalid = await sendTestWhatsApp({ ...input, to: "5215511111111" });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error).toContain("E.164");

    mocks.businessFindUnique.mockResolvedValue(business({ whatsappNumber: "" }));
    const missingNumber = await sendTestWhatsApp(input);
    expect(missingNumber.ok).toBe(false);
    if (!missingNumber.ok) expect(missingNumber.error).toContain("número de WhatsApp");
    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
  });
});

describe("canal Baileys (pruebas)", () => {
  beforeEach(() => {
    vi.stubEnv("WHATSAPP_BAILEYS_ENABLED", "true");
    mocks.sendBaileysText.mockResolvedValue({
      ok: true,
      providerMessageId: "baileys_1",
      providerStatus: "sent",
    });
  });

  it("envía texto aunque la ventana de 24 h esté cerrada", async () => {
    mocks.messageFindUnique.mockResolvedValue(
      outboundMessage({
        conversation: {
          id: "conv_1",
          channel: "WHATSAPP",
          lastInboundAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000),
          contactId: "contact_1",
          contact: { name: "Paco", phone: "+5215511111111" },
        },
      }),
    );

    await executeOutboundJob(job);

    expect(mocks.sendBaileysText).toHaveBeenCalledWith("+5215511111111", "Hola, ¿en qué te ayudo?");
    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
    expect(mocks.messageUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deliveryStatus: "SENT", externalId: "baileys_1" }),
      }),
    );
  });

  it("no exige número ni API key de YCloud", async () => {
    vi.stubEnv("YCLOUD_API_KEY", "");
    mocks.businessFindUnique.mockResolvedValue(
      business({ whatsappNumber: "", reminderTemplate: "" }),
    );

    await executeOutboundJob(job);

    expect(mocks.sendBaileysText).toHaveBeenCalled();
  });

  it("respeta el modo seguro sin tocar el socket", async () => {
    mocks.businessFindUnique.mockResolvedValue(business({ safeMode: true }));

    await executeOutboundJob(job);

    expect(mocks.sendBaileysText).not.toHaveBeenCalled();
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "SIMULATED", simulated: true }),
    );
  });

  it("marca FAILED sin relanzar cuando el número no tiene WhatsApp", async () => {
    mocks.sendBaileysText.mockResolvedValue({
      ok: false,
      error: "El número +5215511111111 no tiene WhatsApp.",
      retryable: false,
    });

    await executeOutboundJob(job);

    expect(mocks.messageUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deliveryStatus: "FAILED" }),
      }),
    );
  });

  it("relanza el job mientras el socket se reconecta", async () => {
    mocks.sendBaileysText.mockResolvedValue({
      ok: false,
      error: "El canal Baileys no está conectado en este proceso.",
      retryable: true,
    });

    await expect(executeOutboundJob(job)).rejects.toThrow("Baileys:");
    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
  });

  it("la prueba del panel no sale por Baileys ni por YCloud", async () => {
    const result = await sendTestWhatsApp({
      businessId: "biz_1",
      to: "+5215511111111",
      text: "hola",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Baileys");
    expect(mocks.sendBaileysText).not.toHaveBeenCalled();
    expect(mocks.sendYCloudMessage).not.toHaveBeenCalled();
  });
});
