import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const activityMock = vi.hoisted(() => ({ recordActivity: vi.fn() }));
const realtimeMock = vi.hoisted(() => ({ publishRealtimeEvent: vi.fn() }));
const outboundMock = vi.hoisted(() => ({ enqueueOutbound: vi.fn() }));

const prismaMock = vi.hoisted(() => ({
  conversation: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
  },
  message: { create: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/prisma-client", () => ({ prisma: prismaMock }));
vi.mock("@/server/safety/activity", () => activityMock);
vi.mock("@/server/realtime/events", () => realtimeMock);
vi.mock("@/server/channels/outbound", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/channels/outbound")>();
  return { ...actual, enqueueOutbound: outboundMock.enqueueOutbound };
});

import {
  closeConversation,
  conversationWindowState,
  filterWhere,
  listConversations,
  parseInboxFilter,
  releaseConversation,
  reopenConversation,
  sendHumanReply,
  takeConversation,
} from "./inbox";

const BUSINESS = "biz_1";
const USER = "user_1";
const NOW = new Date();

function whatsappConversation(overrides: Record<string, unknown> = {}) {
  return {
    id: "conv_1",
    businessId: BUSINESS,
    contactId: "contact_1",
    channel: "WHATSAPP",
    status: "OPEN",
    handoffAt: null,
    handoffReason: null,
    takenById: null,
    takenAt: null,
    lastInboundAt: NOW,
    messages: [],
    takenBy: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  activityMock.recordActivity.mockResolvedValue(undefined);
  realtimeMock.publishRealtimeEvent.mockResolvedValue(undefined);
  outboundMock.enqueueOutbound.mockResolvedValue(undefined);
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) =>
    fn(prismaMock),
  );
  prismaMock.conversation.update.mockResolvedValue({});
  prismaMock.message.create.mockResolvedValue({ id: "msg_1" });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("filtros de la bandeja", () => {
  it("parsea el filtro y cae en atención por defecto", () => {
    expect(parseInboxFilter("mine")).toBe("mine");
    expect(parseInboxFilter("closed")).toBe("closed");
    expect(parseInboxFilter("otro")).toBe("attention");
    expect(parseInboxFilter(undefined)).toBe("attention");
  });

  it("traduce cada filtro a una consulta del negocio", () => {
    expect(filterWhere(BUSINESS, "attention", USER)).toEqual({
      businessId: BUSINESS,
      isTest: false,
      status: { in: ["HANDOFF", "NEEDS_ATTENTION"] },
    });
    expect(filterWhere(BUSINESS, "open", USER)).toEqual({
      businessId: BUSINESS,
      isTest: false,
      status: "OPEN",
    });
    expect(filterWhere(BUSINESS, "mine", USER)).toEqual({
      businessId: BUSINESS,
      isTest: false,
      takenById: USER,
      status: { not: "CLOSED" },
    });
    expect(filterWhere(BUSINESS, "closed", USER)).toEqual({
      businessId: BUSINESS,
      isTest: false,
      status: "CLOSED",
    });
  });

  it("busca por nombre o teléfono sin salir del negocio", async () => {
    prismaMock.conversation.findMany.mockResolvedValue([]);
    await listConversations({ businessId: BUSINESS, filter: "open", userId: USER, search: "ana" });

    const where = prismaMock.conversation.findMany.mock.calls[0][0].where;
    expect(where.businessId).toBe(BUSINESS);
    expect(where.contact.is.OR).toEqual([
      { name: { contains: "ana", mode: "insensitive" } },
      { phone: { contains: "ana" } },
    ]);
  });
});

describe("ventana de 24 h", () => {
  it("WEB siempre puede recibir respuesta", () => {
    expect(conversationWindowState({ channel: "WEB", lastInboundAt: null })).toBe("OPEN");
  });

  it("Baileys no aplica la ventana", () => {
    vi.stubEnv("WHATSAPP_BAILEYS_ENABLED", "true");
    expect(
      conversationWindowState({ channel: "WHATSAPP", lastInboundAt: new Date(0) }),
    ).toBe("OPEN");
  });

  it("YCloud abre con un mensaje entrante reciente y cierra con uno viejo", () => {
    vi.stubEnv("WHATSAPP_BAILEYS_ENABLED", "false");
    expect(conversationWindowState({ channel: "WHATSAPP", lastInboundAt: new Date() })).toBe(
      "OPEN",
    );
    expect(
      conversationWindowState({
        channel: "WHATSAPP",
        lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      }),
    ).toBe("CLOSED");
  });
});

describe("tomar control", () => {
  it("marca HANDOFF y registra al responsable", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(whatsappConversation());

    const result = await takeConversation({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
    });

    expect(result.ok).toBe(true);
    expect(prismaMock.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "HANDOFF",
          takenById: USER,
        }),
      }),
    );
    expect(activityMock.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "CONVERSATION_TAKEN" }),
    );
    expect(realtimeMock.publishRealtimeEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "conversation.updated" }),
    );
  });

  it("no deja quitar el control a otra persona", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(
      whatsappConversation({
        takenById: "otro",
        takenBy: { name: "Luis", email: "luis@example.com" },
      }),
    );

    const result = await takeConversation({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
    });

    expect(result.ok).toBe(false);
    expect(prismaMock.conversation.update).not.toHaveBeenCalled();
  });

  it("no permite tomar una conversación cerrada", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(
      whatsappConversation({ status: "CLOSED" }),
    );

    const result = await takeConversation({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
    });

    expect(result.ok).toBe(false);
  });
});

describe("devolver al asistente", () => {
  it("solo quien tiene el control puede devolverla", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(
      whatsappConversation({ status: "HANDOFF", takenById: "otro" }),
    );

    const result = await releaseConversation({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
    });

    expect(result.ok).toBe(false);
    expect(prismaMock.conversation.update).not.toHaveBeenCalled();
  });

  it("un admin puede liberar y deja la conversación OPEN", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(
      whatsappConversation({ status: "HANDOFF", takenById: "otro" }),
    );

    const result = await releaseConversation({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
      allowOverride: true,
    });

    expect(result.ok).toBe(true);
    expect(prismaMock.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "OPEN",
          takenById: null,
          handoffAt: null,
        }),
      }),
    );
  });
});

describe("cerrar y reabrir", () => {
  it("cerrar deja CLOSED y libera el control", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(
      whatsappConversation({ status: "HANDOFF", takenById: USER }),
    );

    const result = await closeConversation({
      businessId: BUSINESS,
      conversationId: "conv_1",
      actorName: "Ana",
    });

    expect(result.ok).toBe(true);
    expect(prismaMock.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: "CLOSED", takenById: null, takenAt: null },
      }),
    );
  });

  it("reabrir vuelve a OPEN y limpia el handoff", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(
      whatsappConversation({ status: "CLOSED", handoffReason: "queja" }),
    );

    const result = await reopenConversation({
      businessId: BUSINESS,
      conversationId: "conv_1",
      actorName: "Ana",
    });

    expect(result.ok).toBe(true);
    expect(prismaMock.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: "OPEN",
          takenById: null,
          takenAt: null,
          handoffAt: null,
          handoffReason: null,
        },
      }),
    );
  });
});

describe("respuesta humana", () => {
  it("rechaza un mensaje vacío", async () => {
    const result = await sendHumanReply({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
      text: "   ",
    });

    expect(result.ok).toBe(false);
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });

  it("rechaza responder una conversación cerrada", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(
      whatsappConversation({ status: "CLOSED" }),
    );

    const result = await sendHumanReply({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
      text: "Hola",
    });

    expect(result.ok).toBe(false);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it("bloquea texto libre fuera de la ventana de YCloud", async () => {
    vi.stubEnv("WHATSAPP_BAILEYS_ENABLED", "false");
    prismaMock.conversation.findFirst.mockResolvedValue(
      whatsappConversation({
        lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      }),
    );

    const result = await sendHumanReply({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
      text: "Hola",
    });

    expect(result.ok).toBe(false);
    expect(prismaMock.message.create).not.toHaveBeenCalled();
  });

  it("crea el mensaje HUMAN, toma el control y encola el envío", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(whatsappConversation());

    const result = await sendHumanReply({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
      text: "  Te ayudo con eso.  ",
    });

    expect(result.ok).toBe(true);
    expect(prismaMock.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: "HUMAN",
          authorUserId: USER,
          content: "Te ayudo con eso.",
          deliveryStatus: "PENDING",
        }),
      }),
    );
    expect(prismaMock.conversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "HANDOFF",
          takenById: USER,
        }),
      }),
    );
    expect(outboundMock.enqueueOutbound).toHaveBeenCalledWith(
      { businessId: BUSINESS, conversationId: "conv_1", messageId: "msg_1" },
      prismaMock,
    );
    expect(activityMock.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "HUMAN_REPLY" }),
    );
  });

  it("en web no encola envío externo", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(
      whatsappConversation({ channel: "WEB" }),
    );

    const result = await sendHumanReply({
      businessId: BUSINESS,
      conversationId: "conv_1",
      userId: USER,
      actorName: "Ana",
      text: "Hola desde el equipo",
    });

    expect(result.ok).toBe(true);
    expect(outboundMock.enqueueOutbound).not.toHaveBeenCalled();
    expect(prismaMock.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deliveryStatus: undefined }),
      }),
    );
  });
});
