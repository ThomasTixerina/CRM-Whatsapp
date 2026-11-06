import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  enqueueAppointmentEvent,
  purgeIntegrationHistory,
  type AppointmentEventPayload,
} from "./events";

const prismaMock = vi.hoisted(() => ({
  appointment: { findFirst: vi.fn() },
  integrationEvent: {
    create: vi.fn(),
    findUnique: vi.fn(),
    deleteMany: vi.fn(),
  },
}));

vi.mock("@/lib/prisma-client", () => ({ prisma: prismaMock }));

function appointment(overrides: Record<string, unknown> = {}) {
  return {
    id: "apt1",
    conversationId: "conv1",
    contactId: "contact1",
    startAt: new Date("2026-11-10T16:00:00.000Z"),
    endAt: new Date("2026-11-10T17:00:00.000Z"),
    business: { gmailEnabled: true, gmailEvents: ["appointment.confirmed"] },
    contact: { email: "ana@example.com", doNotContact: false },
    conversation: { isTest: false },
    service: { name: "Limpieza" },
    ...overrides,
  };
}

const input = {
  businessId: "b1",
  appointmentId: "apt1",
  type: "appointment.confirmed" as const,
  dedupeKey: "appointment.confirmed:apt1",
};

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.appointment.findFirst.mockResolvedValue(appointment());
  prismaMock.integrationEvent.create.mockResolvedValue({ id: "evt1" });
});

describe("enqueueAppointmentEvent", () => {
  it("crea el evento y su entrega de Gmail cuando todo aplica", async () => {
    const result = await enqueueAppointmentEvent(input);

    expect(result).toEqual({ enqueued: true, eventId: "evt1" });
    const call = prismaMock.integrationEvent.create.mock.calls[0]![0] as {
      data: {
        payload: AppointmentEventPayload;
        dedupeKey: string;
        deliveries: { create: { channel: string; destinationKey: string } };
      };
    };
    expect(call.data.dedupeKey).toBe("appointment.confirmed:apt1");
    expect(call.data.payload).toEqual({
      appointmentId: "apt1",
      conversationId: "conv1",
      contactId: "contact1",
      serviceName: "Limpieza",
      startAt: "2026-11-10T16:00:00.000Z",
      endAt: "2026-11-10T17:00:00.000Z",
    });
    expect(call.data.deliveries.create).toEqual({
      businessId: "b1",
      destinationKey: "gmail",
      channel: "GMAIL",
    });
  });

  it("incluye la fecha anterior al reprogramar", async () => {
    prismaMock.appointment.findFirst.mockResolvedValue(
      appointment({ business: { gmailEnabled: true, gmailEvents: ["appointment.rescheduled"] } }),
    );

    await enqueueAppointmentEvent({
      businessId: "b1",
      appointmentId: "apt1",
      type: "appointment.rescheduled",
      dedupeKey: "appointment.rescheduled:apt1:old:new",
      previousStartAt: new Date("2026-11-09T16:00:00.000Z"),
    });

    const call = prismaMock.integrationEvent.create.mock.calls[0]![0] as {
      data: { payload: AppointmentEventPayload };
    };
    expect(call.data.payload.previousStartAt).toBe("2026-11-09T16:00:00.000Z");
  });

  it("no encola si el contacto no tiene correo", async () => {
    prismaMock.appointment.findFirst.mockResolvedValue(
      appointment({ contact: { email: "   ", doNotContact: false } }),
    );

    const result = await enqueueAppointmentEvent(input);

    expect(result).toEqual({ enqueued: false, reason: "El contacto no tiene correo." });
    expect(prismaMock.integrationEvent.create).not.toHaveBeenCalled();
  });

  it("no encola si el contacto pidió no ser contactado", async () => {
    prismaMock.appointment.findFirst.mockResolvedValue(
      appointment({ contact: { email: "ana@example.com", doNotContact: true } }),
    );

    const result = await enqueueAppointmentEvent(input);

    expect(result).toEqual({
      enqueued: false,
      reason: "El contacto pidió no ser contactado.",
    });
    expect(prismaMock.integrationEvent.create).not.toHaveBeenCalled();
  });

  it("no encola conversaciones de prueba", async () => {
    prismaMock.appointment.findFirst.mockResolvedValue(
      appointment({ conversation: { isTest: true } }),
    );

    const result = await enqueueAppointmentEvent(input);

    expect(result).toEqual({ enqueued: false, reason: "La conversación es de prueba." });
    expect(prismaMock.integrationEvent.create).not.toHaveBeenCalled();
  });

  it("no encola si Gmail está desactivado", async () => {
    prismaMock.appointment.findFirst.mockResolvedValue(
      appointment({ business: { gmailEnabled: false, gmailEvents: ["appointment.confirmed"] } }),
    );

    const result = await enqueueAppointmentEvent(input);

    expect(result).toEqual({ enqueued: false, reason: "Gmail está desactivado." });
    expect(prismaMock.integrationEvent.create).not.toHaveBeenCalled();
  });

  it("no encola un tipo de evento no suscrito", async () => {
    prismaMock.appointment.findFirst.mockResolvedValue(
      appointment({ business: { gmailEnabled: true, gmailEvents: ["appointment.cancelled"] } }),
    );

    const result = await enqueueAppointmentEvent(input);

    expect(result).toEqual({ enqueued: false, reason: "El evento no está suscrito a Gmail." });
    expect(prismaMock.integrationEvent.create).not.toHaveBeenCalled();
  });

  it("trata el duplicado como no encolado y devuelve el evento existente", async () => {
    prismaMock.integrationEvent.create.mockRejectedValue({ code: "P2002" });
    prismaMock.integrationEvent.findUnique.mockResolvedValue({ id: "evt-old" });

    const result = await enqueueAppointmentEvent(input);

    expect(result).toEqual({
      enqueued: false,
      eventId: "evt-old",
      reason: "Evento duplicado.",
    });
  });
});

describe("purgeIntegrationHistory", () => {
  it("borra solo eventos terminales con más de 30 días", async () => {
    prismaMock.integrationEvent.deleteMany.mockResolvedValue({ count: 3 });
    const now = new Date("2026-12-06T00:00:00.000Z");

    const purged = await purgeIntegrationHistory(now);

    expect(purged).toBe(3);
    const call = prismaMock.integrationEvent.deleteMany.mock.calls[0]![0] as {
      where: { occurredAt: { lt: Date }; status: { in: string[] } };
    };
    expect(call.where.occurredAt.lt.toISOString()).toBe("2026-11-06T00:00:00.000Z");
    expect(call.where.status.in).toEqual(["DELIVERED", "PARTIAL", "FAILED", "SKIPPED"]);
  });
});
