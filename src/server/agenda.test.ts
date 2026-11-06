import { beforeEach, describe, expect, it, vi } from "vitest";
import { cancelAppointment, listAgenda, rescheduleAppointment } from "./agenda";

// Pruebas del dominio de agenda (propuesta 0004): cancelar y reprogramar sin
// tocar Google ni la base reales. Las validaciones de horario viven en
// `appointments/slots` y aquí se aíslan para probar la orquestación.

const mocks = vi.hoisted(() => ({
  appointmentFindFirst: vi.fn(),
  appointmentFindMany: vi.fn(),
  appointmentUpdate: vi.fn(),
  schedulerUpdateMany: vi.fn(),
  transaction: vi.fn(),
  scheduleReminder: vi.fn(),
  updateEvent: vi.fn(),
  cancelEvent: vi.fn(),
  fetchBusy: vi.fn(),
  recordActivity: vi.fn(),
  publish: vi.fn(),
  validateSlot: vi.fn(),
  enqueueEvent: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/db", () => ({
  prisma: {
    appointment: {
      findFirst: mocks.appointmentFindFirst,
      findMany: mocks.appointmentFindMany,
      update: mocks.appointmentUpdate,
    },
    schedulerTask: { updateMany: mocks.schedulerUpdateMany },
    $transaction: (operations: Array<Promise<unknown>>) => mocks.transaction(operations),
  },
}));

vi.mock("@/server/schedule/tasks", () => ({ scheduleReminder: mocks.scheduleReminder }));
vi.mock("@/server/integrations/google/calendar", () => ({
  cancelAppointmentEvent: mocks.cancelEvent,
  fetchExternalBusy: mocks.fetchBusy,
  updateAppointmentEventTime: mocks.updateEvent,
}));
vi.mock("@/server/safety/activity", () => ({ recordActivity: mocks.recordActivity }));
vi.mock("@/server/realtime/events", () => ({ publishRealtimeEvent: mocks.publish }));
vi.mock("@/server/appointments/slots", () => ({ validateProposedSlot: mocks.validateSlot }));
vi.mock("@/server/integrations/events", () => ({
  enqueueAppointmentEvent: mocks.enqueueEvent,
}));

function appointmentFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "appt_1",
    businessId: "biz_1",
    conversationId: "conv_1",
    contactId: "contact_1",
    startAt: new Date("2026-11-06T16:00:00Z"),
    endAt: new Date("2026-11-06T16:30:00Z"),
    status: "BOOKED",
    googleEventId: null,
    iCalUID: "ical_1",
    cancelReason: "",
    business: {
      id: "biz_1",
      timezone: "America/Mexico_City",
      safeMode: false,
      oauthAccount: null,
      hours: [],
    },
    contact: { name: "Paco", phone: "+5215511111111" },
    service: { name: "Limpieza dental", durationMinutes: 30 },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.appointmentFindFirst.mockResolvedValue(appointmentFixture());
  mocks.appointmentFindMany.mockResolvedValue([]);
  mocks.appointmentUpdate.mockResolvedValue({});
  mocks.schedulerUpdateMany.mockResolvedValue({ count: 1 });
  mocks.transaction.mockImplementation(async (operations: Array<Promise<unknown>>) =>
    Promise.all(operations),
  );
  mocks.scheduleReminder.mockResolvedValue(undefined);
  mocks.updateEvent.mockResolvedValue({ ok: true, eventId: "evt_1", created: false });
  mocks.cancelEvent.mockResolvedValue({ ok: true, cancelled: true });
  mocks.fetchBusy.mockResolvedValue({ ok: true, busy: [] });
  mocks.recordActivity.mockResolvedValue(undefined);
  mocks.publish.mockResolvedValue(undefined);
  mocks.validateSlot.mockReturnValue({ ok: true });
  mocks.enqueueEvent.mockResolvedValue({ enqueued: true, eventId: "evt_1" });
});

describe("listAgenda", () => {
  function row(id: string, startAt: string, overrides: Record<string, unknown> = {}) {
    return {
      id,
      startAt: new Date(startAt),
      endAt: new Date(new Date(startAt).getTime() + 30 * 60_000),
      status: "BOOKED",
      contact: { name: "Paco", phone: "+5215511111111" },
      conversation: { contact: { name: "Paco", phone: "+5215511111111" } },
      ...overrides,
    };
  }

  it("consulta solo el negocio, excluye pruebas y filtra por fecha local", async () => {
    mocks.appointmentFindMany.mockResolvedValue([
      row("appt_1", "2026-11-05T23:00:00Z"), // 5 nov 17:00 en CDMX
      row("appt_2", "2026-11-06T16:00:00Z"), // 6 nov 10:00 en CDMX
    ]);

    const result = await listAgenda({
      businessId: "biz_1",
      date: "2026-11-05",
      status: "all",
      search: "",
      timeZone: "America/Mexico_City",
    });

    expect(mocks.appointmentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          businessId: "biz_1",
          conversation: { isTest: false },
        }),
      }),
    );
    expect(result.appointments.map((appointment) => appointment.id)).toEqual(["appt_1"]);
    expect(result.counts).toEqual({ total: 1, booked: 1, cancelled: 0 });
  });

  it("la ventana cubre el día local completo incluso en UTC-12", async () => {
    await listAgenda({
      businessId: "biz_1",
      date: "2026-11-06",
      status: "all",
      search: "",
      timeZone: "Etc/GMT+12",
    });

    const where = mocks.appointmentFindMany.mock.calls[0][0].where;
    const from = where.startAt.gte as Date;
    const to = where.startAt.lte as Date;
    // 6 nov 23:59 en UTC-12 equivale a 7 nov 11:59 UTC.
    expect(from.getTime()).toBeLessThanOrEqual(new Date("2026-11-05T10:00:00Z").getTime());
    expect(to.getTime()).toBeGreaterThanOrEqual(new Date("2026-11-07T11:59:00Z").getTime());
  });

  it("busca por nombre o teléfono sin perder los contadores del día", async () => {
    mocks.appointmentFindMany.mockResolvedValue([
      row("appt_1", "2026-11-05T23:00:00Z"),
      row("appt_2", "2026-11-05T18:00:00Z", {
        contact: { name: "Ana", phone: "+5215599999999" },
        conversation: { contact: { name: "Ana", phone: "+5215599999999" } },
      }),
    ]);

    const result = await listAgenda({
      businessId: "biz_1",
      date: "2026-11-05",
      status: "all",
      search: "ana",
      timeZone: "America/Mexico_City",
    });

    expect(result.appointments.map((appointment) => appointment.id)).toEqual(["appt_2"]);
    expect(result.counts.total).toBe(2);
  });

  it("aplica el filtro de estado en la consulta", async () => {
    mocks.appointmentFindMany.mockResolvedValue([]);

    await listAgenda({
      businessId: "biz_1",
      date: "2026-11-05",
      status: "CANCELLED",
      search: "",
      timeZone: "America/Mexico_City",
    });

    expect(mocks.appointmentFindMany.mock.calls[0][0].where.status).toBe("CANCELLED");
  });
});

describe("cancelAppointment", () => {
  it("cancela localmente, omite recordatorios y cancela Calendar", async () => {
    mocks.appointmentFindFirst.mockResolvedValue(
      appointmentFixture({
        googleEventId: "evt_1",
        business: {
          id: "biz_1",
          timezone: "America/Mexico_City",
          safeMode: false,
          oauthAccount: { id: "oauth_1" },
          hours: [],
        },
      }),
    );

    const result = await cancelAppointment({
      businessId: "biz_1",
      appointmentId: "appt_1",
      actorName: "Ana",
      reason: "El paciente llamó",
    });

    expect(result).toEqual({ ok: true, calendar: "cancelled" });
    expect(mocks.appointmentUpdate).toHaveBeenCalledWith({
      where: { id: "appt_1" },
      data: {
        status: "CANCELLED",
        cancelledAt: expect.any(Date),
        cancelReason: "El paciente llamó",
      },
    });
    expect(mocks.schedulerUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          appointmentId: "appt_1",
          status: "PENDING",
        }),
        data: expect.objectContaining({ status: "SKIPPED" }),
      }),
    );
    expect(mocks.cancelEvent).toHaveBeenCalledWith({
      businessId: "biz_1",
      googleEventId: "evt_1",
      iCalUID: "ical_1",
    });
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "APPOINTMENT_CANCELLED" }),
    );
    expect(mocks.enqueueEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "appointment.cancelled",
        appointmentId: "appt_1",
        dedupeKey: "appointment.cancelled:appt_1",
      }),
    );
  });

  it("es idempotente: una cita ya cancelada no vuelve a escribir", async () => {
    mocks.appointmentFindFirst.mockResolvedValue(
      appointmentFixture({ status: "CANCELLED" }),
    );

    const result = await cancelAppointment({
      businessId: "biz_1",
      appointmentId: "appt_1",
      actorName: "Ana",
      reason: "",
    });

    expect(result).toEqual({ ok: true, calendar: "skipped" });
    expect(mocks.appointmentUpdate).not.toHaveBeenCalled();
    expect(mocks.cancelEvent).not.toHaveBeenCalled();
    expect(mocks.enqueueEvent).not.toHaveBeenCalled();
  });

  it("no cancela el evento si el modo seguro está activo", async () => {
    mocks.appointmentFindFirst.mockResolvedValue(
      appointmentFixture({
        googleEventId: "evt_1",
        business: {
          id: "biz_1",
          timezone: "America/Mexico_City",
          safeMode: true,
          oauthAccount: { id: "oauth_1" },
          hours: [],
        },
      }),
    );

    const result = await cancelAppointment({
      businessId: "biz_1",
      appointmentId: "appt_1",
      actorName: "Ana",
      reason: "",
    });

    expect(result).toEqual({ ok: true, calendar: "skipped" });
    expect(mocks.cancelEvent).not.toHaveBeenCalled();
  });
});

describe("rescheduleAppointment", () => {
  it("mueve la cita, recrea el recordatorio y actualiza Calendar", async () => {
    mocks.appointmentFindFirst.mockResolvedValue(
      appointmentFixture({ googleEventId: "evt_1" }),
    );
    const startAt = new Date("2026-11-06T18:00:00Z");

    const result = await rescheduleAppointment({
      businessId: "biz_1",
      appointmentId: "appt_1",
      startAt,
      actorName: "Ana",
    });

    expect(result).toEqual({ ok: true, calendar: "updated" });
    expect(mocks.appointmentFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ conversation: { isTest: false } }),
      }),
    );
    expect(mocks.validateSlot).toHaveBeenCalledWith(
      expect.objectContaining({ startAt, durationMinutes: 30 }),
    );
    expect(mocks.appointmentUpdate).toHaveBeenCalledWith({
      where: { id: "appt_1" },
      data: { startAt, endAt: new Date("2026-11-06T18:30:00Z") },
    });
    expect(mocks.scheduleReminder).toHaveBeenCalledWith({
      businessId: "biz_1",
      conversationId: "conv_1",
      appointmentId: "appt_1",
      startAt,
    });
    expect(mocks.updateEvent).toHaveBeenCalledWith("appt_1");
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "APPOINTMENT_RESCHEDULED" }),
    );
    expect(mocks.enqueueEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "appointment.rescheduled",
        appointmentId: "appt_1",
        previousStartAt: new Date("2026-11-06T16:00:00Z"),
        dedupeKey:
          "appointment.rescheduled:appt_1:2026-11-06T16:00:00.000Z:2026-11-06T18:00:00.000Z",
      }),
    );
  });

  it("rechaza una cita cancelada", async () => {
    mocks.appointmentFindFirst.mockResolvedValue(
      appointmentFixture({ status: "CANCELLED" }),
    );

    const result = await rescheduleAppointment({
      businessId: "biz_1",
      appointmentId: "appt_1",
      startAt: new Date("2026-11-06T18:00:00Z"),
      actorName: "Ana",
    });

    expect(result.ok).toBe(false);
    expect(mocks.appointmentUpdate).not.toHaveBeenCalled();
  });

  it("no mueve nada si el horario no es válido", async () => {
    mocks.validateSlot.mockReturnValue({ ok: false, reason: "Fuera del horario del negocio." });

    const result = await rescheduleAppointment({
      businessId: "biz_1",
      appointmentId: "appt_1",
      startAt: new Date("2026-11-06T18:00:00Z"),
      actorName: "Ana",
    });

    expect(result).toEqual({ ok: false, error: "Fuera del horario del negocio." });
    expect(mocks.appointmentUpdate).not.toHaveBeenCalled();
    expect(mocks.scheduleReminder).not.toHaveBeenCalled();
  });

  it("bloquea la reprogramación si no puede leer FreeBusy (ADR-0009)", async () => {
    mocks.appointmentFindFirst.mockResolvedValue(
      appointmentFixture({
        business: {
          id: "biz_1",
          timezone: "America/Mexico_City",
          safeMode: false,
          oauthAccount: { id: "oauth_1" },
          hours: [],
        },
      }),
    );
    mocks.fetchBusy.mockResolvedValue({ ok: false, error: "token expirado" });

    const result = await rescheduleAppointment({
      businessId: "biz_1",
      appointmentId: "appt_1",
      startAt: new Date("2026-11-06T18:00:00Z"),
      actorName: "Ana",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Google Calendar");
    expect(mocks.appointmentUpdate).not.toHaveBeenCalled();
  });
});
