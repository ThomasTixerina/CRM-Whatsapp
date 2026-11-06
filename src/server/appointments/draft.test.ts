import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirmAppointment } from "./draft";

const mocks = vi.hoisted(() => ({
  draftFindFirst: vi.fn(),
  draftUpdate: vi.fn(),
  appointmentFindUnique: vi.fn(),
  appointmentCreate: vi.fn(),
  enqueueEvent: vi.fn(),
}));

vi.mock("@/lib/prisma-client", () => ({
  prisma: {
    appointmentDraft: {
      findFirst: mocks.draftFindFirst,
      update: mocks.draftUpdate,
    },
    appointment: {
      findUnique: mocks.appointmentFindUnique,
      create: mocks.appointmentCreate,
    },
  },
}));

vi.mock("@/server/schedule/tasks", () => ({
  scheduleReminder: vi.fn(async () => undefined),
}));

vi.mock("@/server/integrations/google/calendar", () => ({
  syncAppointmentToCalendar: vi.fn(async () => ({ ok: true, eventId: "evt", created: true })),
}));

vi.mock("@/server/integrations/events", () => ({
  enqueueAppointmentEvent: mocks.enqueueEvent,
}));

const draft = {
  id: "draft_1",
  businessId: "biz_1",
  conversationId: "conv_1",
  contactId: "contact_1",
  serviceId: null,
  startAt: new Date("2026-11-02T16:00:00Z"),
  endAt: new Date("2026-11-02T16:30:00Z"),
  status: "PENDING" as const,
  tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
  createdAt: new Date("2026-11-01T10:00:00Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.draftFindFirst.mockResolvedValue(draft);
  mocks.draftUpdate.mockResolvedValue({ ...draft, status: "CONFIRMED" });
  mocks.appointmentFindUnique.mockResolvedValue(null);
  mocks.appointmentCreate.mockResolvedValue({
    id: "appt_1",
    businessId: draft.businessId,
    conversationId: draft.conversationId,
    startAt: draft.startAt,
  });
  mocks.enqueueEvent.mockResolvedValue({ enqueued: true, eventId: "evt_1" });
});

describe("confirmAppointment — consentimiento (ADR-0004)", () => {
  it("rechaza confirmar si el cliente no escribió después de la propuesta (mismo turno)", async () => {
    const result = await confirmAppointment("conv_1", new Date("2026-11-01T09:59:00Z"));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("siguiente mensaje");
    expect(mocks.appointmentCreate).not.toHaveBeenCalled();
  });

  it("confirma cuando hay un mensaje del cliente posterior a la propuesta", async () => {
    const result = await confirmAppointment("conv_1", new Date("2026-11-01T10:05:00Z"));

    expect(result).toEqual({ ok: true, appointmentId: "appt_1" });
    expect(mocks.appointmentCreate).toHaveBeenCalledOnce();
    expect(mocks.draftUpdate).toHaveBeenCalledWith({
      where: { id: draft.id },
      data: { status: "CONFIRMED" },
    });
    expect(mocks.enqueueEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "appointment.confirmed",
        appointmentId: "appt_1",
        dedupeKey: "appointment.confirmed:appt_1",
      }),
    );
  });

  it("rechaza si el turno no tiene mensaje de cliente", async () => {
    const result = await confirmAppointment("conv_1", null);

    expect(result.ok).toBe(false);
    expect(mocks.appointmentCreate).not.toHaveBeenCalled();
  });

  it("no crea nada si la propuesta expiró", async () => {
    mocks.draftFindFirst.mockResolvedValue({
      ...draft,
      tokenExpiresAt: new Date(Date.now() - 1000),
    });

    const result = await confirmAppointment("conv_1", new Date("2026-11-01T10:05:00Z"));

    expect(result.ok).toBe(false);
    expect(mocks.appointmentCreate).not.toHaveBeenCalled();
  });

  it("es idempotente: una propuesta ya confirmada devuelve la cita existente", async () => {
    mocks.draftFindFirst.mockResolvedValue({ ...draft, status: "CONFIRMED" });
    mocks.appointmentFindUnique.mockResolvedValue({
      id: "appt_existing",
      businessId: draft.businessId,
      conversationId: draft.conversationId,
      startAt: draft.startAt,
    });

    const result = await confirmAppointment("conv_1", new Date("2026-11-01T10:05:00Z"));

    expect(result).toEqual({ ok: true, appointmentId: "appt_existing" });
    expect(mocks.appointmentCreate).not.toHaveBeenCalled();
  });
});
