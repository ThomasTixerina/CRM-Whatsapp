import { beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "./run-turn";

const mocks = vi.hoisted(() => ({
  conversationFindUnique: vi.fn(),
  conversationUpdate: vi.fn(),
  businessFindUnique: vi.fn(),
  messageFindMany: vi.fn(),
  messageFindUnique: vi.fn(),
  messageCreate: vi.fn(),
  agentJobCreate: vi.fn(),
  chatCompletion: vi.fn(),
  toolHandler: vi.fn(async () => "ok"),
  recordActivity: vi.fn(async () => undefined),
  publishRealtimeEvent: vi.fn(async () => undefined),
}));

vi.mock("@/lib/prisma-client", () => {
  const prisma = {
    conversation: {
      findUnique: mocks.conversationFindUnique,
      update: mocks.conversationUpdate,
    },
    business: { findUnique: mocks.businessFindUnique },
    message: {
      findMany: mocks.messageFindMany,
      findUnique: mocks.messageFindUnique,
      create: mocks.messageCreate,
    },
    agentJob: { create: mocks.agentJobCreate },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  return { prisma };
});

vi.mock("@/server/prompt", () => ({ buildSystemPrompt: () => "system" }));

vi.mock("@/server/agent/llm", () => ({ chatCompletion: mocks.chatCompletion }));

vi.mock("@/server/tools/registry", async () => {
  const { z } = await import("zod");
  return {
    baseTools: () => [
      {
        name: "tool",
        description: "herramienta de prueba",
        parameters: z.object({}),
        handler: mocks.toolHandler,
      },
    ],
  };
});

vi.mock("@/server/safety/urgency", () => ({ detectUrgency: () => false }));
vi.mock("@/server/safety/activity", () => ({ recordActivity: mocks.recordActivity }));
vi.mock("@/server/realtime/events", () => ({ publishRealtimeEvent: mocks.publishRealtimeEvent }));

function completion(toolCalls: Array<{ id: string; name: string; arguments: string }>, text = "") {
  return {
    ok: true as const,
    result: { text, toolCalls, promptTokens: 1, completionTokens: 1 },
  };
}

function toolCall(id: string) {
  return { id, name: "tool", arguments: "{}" };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.conversationFindUnique.mockResolvedValue({
    id: "conv_1",
    status: "OPEN",
    channel: "WHATSAPP",
    contactId: "contact_1",
    contact: { id: "contact_1" },
  });
  mocks.businessFindUnique.mockResolvedValue({
    id: "biz_1",
    assistantOn: true,
    aiModel: null,
    behavior: { handoffUrgencia: false, urgencyTerms: "" },
    hours: [],
    services: [],
    faqs: [],
  });
  mocks.messageFindMany.mockResolvedValue([{ role: "USER", content: "quiero una cita" }]);
  mocks.messageFindUnique.mockResolvedValue(null);
  mocks.messageCreate.mockResolvedValue({ id: "msg_out" });
  mocks.agentJobCreate.mockResolvedValue({ id: "job_out" });
  mocks.conversationUpdate.mockResolvedValue({ id: "conv_1" });
});

describe("runTurn — límite de herramientas (criterio 14)", () => {
  it("ejecuta como máximo 5 y rechaza la sexta aunque llegue en el mismo lote", async () => {
    mocks.chatCompletion
      .mockResolvedValueOnce(completion([1, 2, 3, 4, 5].map((n) => toolCall(`call_${n}`))))
      .mockResolvedValueOnce(completion([toolCall("call_6")]))
      .mockResolvedValueOnce(completion([], "Listo, quedó agendado."));

    await runTurn({ businessId: "biz_1", conversationId: "conv_1" });

    expect(mocks.toolHandler).toHaveBeenCalledTimes(5);

    const finalCall = mocks.chatCompletion.mock.calls[2][0] as { tools?: unknown[]; messages: unknown[] };
    expect(finalCall.tools).toEqual([]);

    const rejected = (finalCall.messages as Array<{ role: string; content: string | null }>).find(
      (m) => m.role === "tool" && (m.content ?? "").includes("Límite"),
    );
    expect(rejected).toBeTruthy();
    expect(mocks.messageCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ content: "Listo, quedó agendado." }) }),
    );
  });
});

describe("runTurn — entrega saliente", () => {
  it("encola un job OUTBOUND al responder por WhatsApp", async () => {
    mocks.chatCompletion.mockResolvedValueOnce(completion([], "Hola, ¿en qué te ayudo?"));

    await runTurn({ businessId: "biz_1", conversationId: "conv_1", turnId: "job_turn_1" });

    expect(mocks.messageCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deliveryStatus: "PENDING",
          messageKey: "turn:job_turn_1",
        }),
      }),
    );
    expect(mocks.agentJobCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: "OUTBOUND",
          dedupeKey: "outbound:msg_out",
          payload: { messageId: "msg_out" },
        }),
      }),
    );
  });

  it("no repite la respuesta si el turno ya se persistió (reintento del job)", async () => {
    mocks.messageFindUnique.mockResolvedValue({ id: "msg_previo" });

    await runTurn({ businessId: "biz_1", conversationId: "conv_1", turnId: "job_turn_1" });

    expect(mocks.chatCompletion).not.toHaveBeenCalled();
    expect(mocks.messageCreate).not.toHaveBeenCalled();
    expect(mocks.agentJobCreate).not.toHaveBeenCalled();
  });

  it("no encola entrega externa para el chat web", async () => {
    mocks.conversationFindUnique.mockResolvedValueOnce({
      id: "conv_web",
      status: "OPEN",
      channel: "WEB",
      contactId: null,
      contact: null,
    });
    mocks.chatCompletion.mockResolvedValueOnce(completion([], "Hola desde la web"));

    await runTurn({ businessId: "biz_1", conversationId: "conv_web" });

    expect(mocks.agentJobCreate).not.toHaveBeenCalled();
    expect(mocks.messageCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ deliveryStatus: undefined }),
      }),
    );
  });
});
