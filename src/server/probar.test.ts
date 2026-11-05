import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const prismaMock = vi.hoisted(() => ({
  business: { findUnique: vi.fn() },
  conversation: {
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    findUnique: vi.fn(),
    delete: vi.fn(),
  },
  message: { create: vi.fn(), findMany: vi.fn() },
  activity: { deleteMany: vi.fn() },
  $transaction: vi.fn(),
}));

const runTurnMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/prisma-client", () => ({ prisma: prismaMock }));
vi.mock("@/server/agent/run-turn", () => ({ runTurn: runTurnMock }));

import {
  getOrCreateTestConversation,
  resetTestConversation,
  sendTestMessage,
  toTestMessage,
} from "./probar";

const BUSINESS = "biz_1";
const USER = "user_1";

function testConversation(overrides: Record<string, unknown> = {}) {
  return {
    id: "conv_test",
    businessId: BUSINESS,
    channel: "WEB",
    status: "OPEN",
    isTest: true,
    meta: { probarOwnerId: USER },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.$transaction.mockImplementation(async (fn: (tx: typeof prismaMock) => unknown) =>
    fn(prismaMock),
  );
  prismaMock.business.findUnique.mockResolvedValue({
    assistantOn: true,
    behavior: { id: "behavior_1" },
  });
  prismaMock.conversation.findFirst.mockResolvedValue(testConversation());
  prismaMock.conversation.create.mockResolvedValue(testConversation());
  prismaMock.conversation.update.mockResolvedValue({});
  prismaMock.conversation.findUnique.mockResolvedValue({ status: "OPEN" });
  prismaMock.conversation.delete.mockResolvedValue({});
  prismaMock.message.create.mockResolvedValue({
    id: "msg_1",
    role: "USER",
    content: "Hola",
    createdAt: new Date(),
    toolCalls: null,
  });
  prismaMock.message.findMany.mockResolvedValue([
    { id: "msg_1", role: "USER", content: "Hola", createdAt: new Date(), toolCalls: null },
    {
      id: "msg_2",
      role: "ASSISTANT",
      content: "¿En qué te ayudo?",
      createdAt: new Date(),
      toolCalls: null,
    },
  ]);
  runTurnMock.mockResolvedValue(undefined);
});

describe("conversación de prueba", () => {
  it("reutiliza la conversación de prueba del usuario", async () => {
    const conversation = await getOrCreateTestConversation({
      businessId: BUSINESS,
      userId: USER,
    });

    expect(conversation.id).toBe("conv_test");
    expect(prismaMock.conversation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: BUSINESS,
          isTest: true,
          meta: { path: ["probarOwnerId"], equals: USER },
        }),
      }),
    );
    expect(prismaMock.conversation.create).not.toHaveBeenCalled();
  });

  it("crea una conversación nueva cuando no existe", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(null);

    await getOrCreateTestConversation({ businessId: BUSINESS, userId: USER });

    expect(prismaMock.conversation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        businessId: BUSINESS,
        channel: "WEB",
        isTest: true,
        meta: { probarOwnerId: USER, kind: "probar" },
      }),
    });
  });

  it("al reiniciar borra la anterior y crea otra", async () => {
    prismaMock.conversation.findFirst
      .mockResolvedValueOnce(testConversation())
      .mockResolvedValueOnce(null);

    await resetTestConversation({ businessId: BUSINESS, userId: USER });

    expect(prismaMock.activity.deleteMany).toHaveBeenCalledWith({
      where: { conversationId: "conv_test" },
    });
    expect(prismaMock.conversation.delete).toHaveBeenCalledWith({
      where: { id: "conv_test" },
    });
    expect(prismaMock.conversation.create).toHaveBeenCalled();
  });
});

describe("enviar mensaje de prueba", () => {
  it("rechaza un mensaje vacío", async () => {
    const result = await sendTestMessage({ businessId: BUSINESS, userId: USER, text: "  " });
    expect(result.ok).toBe(false);
    expect(runTurnMock).not.toHaveBeenCalled();
  });

  it("rechaza si el asistente está apagado", async () => {
    prismaMock.business.findUnique.mockResolvedValue({
      assistantOn: false,
      behavior: { id: "behavior_1" },
    });

    const result = await sendTestMessage({ businessId: BUSINESS, userId: USER, text: "Hola" });
    expect(result.ok).toBe(false);
    expect(runTurnMock).not.toHaveBeenCalled();
  });

  it("rechaza si la prueba ya fue pasada a una persona", async () => {
    prismaMock.conversation.findFirst.mockResolvedValue(
      testConversation({ status: "HANDOFF" }),
    );

    const result = await sendTestMessage({ businessId: BUSINESS, userId: USER, text: "Hola" });
    expect(result.ok).toBe(false);
    expect(runTurnMock).not.toHaveBeenCalled();
  });

  it("guarda el mensaje, ejecuta el turno y devuelve los mensajes nuevos", async () => {
    const result = await sendTestMessage({
      businessId: BUSINESS,
      userId: USER,
      text: "  ¿Cuánto cuesta una limpieza?  ",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(prismaMock.message.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        conversationId: "conv_test",
        role: "USER",
        content: "¿Cuánto cuesta una limpieza?",
      }),
    });
    expect(runTurnMock).toHaveBeenCalledWith({
      businessId: BUSINESS,
      conversationId: "conv_test",
    });
    expect(result.messages).toHaveLength(2);
    expect(result.messages[1]?.role).toBe("ASSISTANT");
    expect(result.status).toBe("OPEN");
  });
});

describe("serialización", () => {
  it("convierte la fecha a ISO y conserva el rol", () => {
    const dto = toTestMessage({
      id: "m1",
      role: "ASSISTANT",
      content: "Hola",
      createdAt: new Date("2026-11-04T10:00:00Z"),
      toolCalls: [{ name: "propose_appointment" }],
    });
    expect(dto.createdAt).toBe("2026-11-04T10:00:00.000Z");
    expect(dto.role).toBe("ASSISTANT");
    expect(dto.toolCalls).toEqual([{ name: "propose_appointment" }]);
  });
});
