import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteContact,
  exportContactData,
  getContact,
  listContacts,
  setContactOptOut,
  updateContact,
} from "./contacts";

// Pruebas de contactos y derechos ARCO (propuesta 0004, fase 3). El punto
// central es el aislamiento: toda consulta y mutación debe filtrar por el
// negocio de la sesión, aunque el id exista en otro negocio.

const mocks = vi.hoisted(() => ({
  contactFindMany: vi.fn(),
  contactCount: vi.fn(),
  contactFindFirst: vi.fn(),
  contactUpdate: vi.fn(),
  contactDelete: vi.fn(),
  messageCount: vi.fn(),
  appointmentCount: vi.fn(),
  appointmentFindMany: vi.fn(),
  draftCount: vi.fn(),
  activityCount: vi.fn(),
  businessFindMany: vi.fn(),
  conversationDeleteMany: vi.fn(),
  recordActivity: vi.fn(),
  cancelEvent: vi.fn(),
  skipReminders: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/db", () => ({
  prisma: {
    contact: {
      findMany: mocks.contactFindMany,
      count: mocks.contactCount,
      findFirst: mocks.contactFindFirst,
      update: mocks.contactUpdate,
      delete: mocks.contactDelete,
    },
    message: { count: mocks.messageCount },
    appointment: {
      count: mocks.appointmentCount,
      findMany: mocks.appointmentFindMany,
    },
    appointmentDraft: { count: mocks.draftCount },
    activity: { count: mocks.activityCount },
    business: { findMany: mocks.businessFindMany },
    conversation: { deleteMany: mocks.conversationDeleteMany },
  },
}));

vi.mock("@/server/safety/activity", () => ({ recordActivity: mocks.recordActivity }));
vi.mock("@/server/integrations/google/calendar", () => ({
  cancelAppointmentEvent: mocks.cancelEvent,
}));
vi.mock("@/server/agenda", () => ({ skipRemindersForContact: mocks.skipReminders }));

const BUSINESS = "biz_1";

function contactFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: "contact_1",
    businessId: BUSINESS,
    name: "Paco",
    phone: "+5215511111111",
    email: "",
    note: "",
    doNotContact: false,
    optedOutAt: null,
    createdAt: new Date("2026-11-01T10:00:00Z"),
    updatedAt: new Date("2026-11-02T10:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.contactFindMany.mockResolvedValue([]);
  mocks.contactCount.mockResolvedValue(0);
  mocks.contactFindFirst.mockResolvedValue(null);
  mocks.contactUpdate.mockResolvedValue({});
  mocks.contactDelete.mockResolvedValue({});
  mocks.messageCount.mockResolvedValue(0);
  mocks.appointmentCount.mockResolvedValue(0);
  mocks.appointmentFindMany.mockResolvedValue([]);
  mocks.draftCount.mockResolvedValue(0);
  mocks.activityCount.mockResolvedValue(0);
  mocks.businessFindMany.mockResolvedValue([]);
  mocks.conversationDeleteMany.mockResolvedValue({ count: 0 });
  mocks.recordActivity.mockResolvedValue(undefined);
  mocks.cancelEvent.mockResolvedValue({ ok: true, cancelled: true });
  mocks.skipReminders.mockResolvedValue(0);
});

describe("listContacts", () => {
  it("siempre filtra por el negocio de la sesión", async () => {
    const result = await listContacts({ businessId: BUSINESS, search: "" });

    expect(result).toEqual({
      contacts: [],
      counts: { total: 0, optedOut: 0, withAppointments: 0 },
    });
    expect(mocks.contactFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { businessId: BUSINESS } }),
    );
    for (const call of mocks.contactCount.mock.calls) {
      expect(call[0].where.businessId).toBe(BUSINESS);
    }
    expect(mocks.contactFindMany.mock.calls[0][0].include._count).toEqual({
      select: {
        conversations: { where: { isTest: false } },
        appointments: { where: { conversation: { isTest: false } } },
      },
    });
    expect(mocks.contactCount.mock.calls[2][0].where.appointments).toEqual({
      some: { status: "BOOKED", conversation: { isTest: false } },
    });
  });

  it("busca por nombre, teléfono o correo dentro del negocio", async () => {
    await listContacts({ businessId: BUSINESS, search: "  Paco  " });

    const where = mocks.contactFindMany.mock.calls[0][0].where;
    expect(where.businessId).toBe(BUSINESS);
    expect(where.OR).toEqual([
      { name: { contains: "Paco", mode: "insensitive" } },
      { phone: { contains: "Paco" } },
      { email: { contains: "Paco", mode: "insensitive" } },
    ]);
  });
});

describe("getContact", () => {
  it("pide id y negocio juntos: un id de otro negocio no se lee", async () => {
    await getContact({ businessId: BUSINESS, contactId: "contact_1" });

    expect(mocks.contactFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "contact_1", businessId: BUSINESS },
      }),
    );
    expect(mocks.contactFindFirst.mock.calls[0][0].include.appointments.where).toEqual({
      conversation: { isTest: false },
    });
  });
});

describe("updateContact", () => {
  it("rechaza nombres vacíos y correos inválidos antes de tocar la base", async () => {
    await expect(
      updateContact({
        businessId: BUSINESS,
        contactId: "contact_1",
        name: "   ",
        email: "",
        note: "",
        actorName: "Ana",
      }),
    ).resolves.toEqual({ ok: false, error: "El nombre no puede quedar vacío." });

    await expect(
      updateContact({
        businessId: BUSINESS,
        contactId: "contact_1",
        name: "Paco",
        email: "no-es-correo",
        note: "",
        actorName: "Ana",
      }),
    ).resolves.toEqual({ ok: false, error: "El correo no tiene un formato válido." });

    expect(mocks.contactFindFirst).not.toHaveBeenCalled();
  });

  it("no actualiza un contacto de otro negocio", async () => {
    mocks.contactFindFirst.mockResolvedValue(null);

    const result = await updateContact({
      businessId: BUSINESS,
      contactId: "contact_ajeno",
      name: "Paco",
      email: "",
      note: "",
      actorName: "Ana",
    });

    expect(result).toEqual({ ok: false, error: "Contacto no encontrado." });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.recordActivity).not.toHaveBeenCalled();
  });

  it("guarda solo los campos cambiados y deja Activity", async () => {
    mocks.contactFindFirst.mockResolvedValue(
      contactFixture({ name: "Paco", email: "", note: "" }),
    );

    const result = await updateContact({
      businessId: BUSINESS,
      contactId: "contact_1",
      name: "  Paco  ",
      email: "paco@example.com",
      note: "  Alergia a la penicilina  ",
      actorName: "Ana",
    });

    expect(result).toEqual({ ok: true, message: "Datos del contacto actualizados." });
    expect(mocks.contactUpdate).toHaveBeenCalledWith({
      where: { id: "contact_1" },
      data: { name: "Paco", email: "paco@example.com", note: "Alergia a la penicilina" },
    });
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        businessId: BUSINESS,
        contactId: "contact_1",
        kind: "CONTACT_UPDATED",
        summary: "Contacto Paco actualizado por Ana: correo, nota.",
      }),
    );
  });
});

describe("setContactOptOut", () => {
  it("no cambia la preferencia de un contacto de otro negocio", async () => {
    mocks.contactFindFirst.mockResolvedValue(null);

    const result = await setContactOptOut({
      businessId: BUSINESS,
      contactId: "contact_ajeno",
      doNotContact: true,
      actorName: "Ana",
    });

    expect(result).toEqual({ ok: false, error: "Contacto no encontrado." });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
  });

  it("registra la oposición y cancela recordatorios pendientes", async () => {
    mocks.contactFindFirst.mockResolvedValue(contactFixture({ doNotContact: false }));
    mocks.skipReminders.mockResolvedValue(2);

    const result = await setContactOptOut({
      businessId: BUSINESS,
      contactId: "contact_1",
      doNotContact: true,
      actorName: "Ana",
    });

    expect(result.ok).toBe(true);
    expect(mocks.contactUpdate).toHaveBeenCalledWith({
      where: { id: "contact_1" },
      data: { doNotContact: true, optedOutAt: expect.any(Date) },
    });
    expect(mocks.skipReminders).toHaveBeenCalledWith({
      businessId: BUSINESS,
      contactId: "contact_1",
      reason: expect.stringContaining("oposición ARCO"),
    });
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "CONTACT_OPTED_OUT",
        summary: expect.stringContaining("2 recordatorio(s)"),
      }),
    );
  });

  it("retirar la oposición vuelve a permitir recordatorios", async () => {
    mocks.contactFindFirst.mockResolvedValue(
      contactFixture({ doNotContact: true, optedOutAt: new Date() }),
    );

    const result = await setContactOptOut({
      businessId: BUSINESS,
      contactId: "contact_1",
      doNotContact: false,
      actorName: "Ana",
    });

    expect(result.ok).toBe(true);
    expect(mocks.contactUpdate).toHaveBeenCalledWith({
      where: { id: "contact_1" },
      data: { doNotContact: false, optedOutAt: null },
    });
    expect(mocks.skipReminders).not.toHaveBeenCalled();
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "CONTACT_OPTED_IN" }),
    );
  });

  it("no escribe si la preferencia ya estaba guardada", async () => {
    mocks.contactFindFirst.mockResolvedValue(contactFixture({ doNotContact: true }));

    const result = await setContactOptOut({
      businessId: BUSINESS,
      contactId: "contact_1",
      doNotContact: true,
      actorName: "Ana",
    });

    expect(result).toEqual({ ok: true, message: "La preferencia ya estaba guardada." });
    expect(mocks.contactUpdate).not.toHaveBeenCalled();
    expect(mocks.recordActivity).not.toHaveBeenCalled();
  });
});

describe("exportContactData", () => {
  it("no exporta datos de otro negocio", async () => {
    mocks.contactFindFirst.mockResolvedValue(null);

    const result = await exportContactData({
      businessId: BUSINESS,
      contactId: "contact_ajeno",
      actorName: "Ana",
    });

    expect(result).toEqual({ ok: false, error: "Contacto no encontrado." });
    expect(mocks.recordActivity).not.toHaveBeenCalled();
  });

  it("devuelve contacto, mensajes, citas y actividad del negocio", async () => {
    mocks.contactFindFirst.mockResolvedValue({
      ...contactFixture(),
      business: { id: BUSINESS, name: "Corpo Dental" },
      conversations: [
        {
          id: "conv_1",
          channel: "WHATSAPP",
          status: "OPEN",
          createdAt: new Date("2026-11-01T11:00:00Z"),
          lastMessageAt: new Date("2026-11-02T11:00:00Z"),
          lastInboundAt: null,
          messages: [
            {
              id: "msg_1",
              role: "USER",
              content: "Hola",
              deliveryStatus: null,
              createdAt: new Date("2026-11-02T11:00:00Z"),
            },
          ],
        },
      ],
      appointments: [
        {
          id: "appt_1",
          status: "BOOKED",
          startAt: new Date("2026-11-05T23:00:00Z"),
          endAt: new Date("2026-11-05T23:30:00Z"),
          cancelledAt: null,
          cancelReason: "",
          service: { name: "Limpieza dental" },
        },
      ],
      activities: [
        {
          kind: "CONTACT_CREATED",
          summary: "Contacto creado.",
          createdAt: new Date("2026-11-01T10:00:00Z"),
        },
      ],
    });

    const result = await exportContactData({
      businessId: BUSINESS,
      contactId: "contact_1",
      actorName: "Ana",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(mocks.contactFindFirst.mock.calls[0][0].include.appointments.where).toEqual({
      conversation: { isTest: false },
    });
    expect(result.data.business.name).toBe("Corpo Dental");
    expect(result.data.conversations[0].messages[0].content).toBe("Hola");
    expect(result.data.appointments[0].service).toBe("Limpieza dental");
    expect(result.data.activity[0].kind).toBe("CONTACT_CREATED");
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "CONTACT_EXPORTED",
        summary: expect.stringContaining("Datos del contacto Paco exportados"),
      }),
    );
  });
});

describe("deleteContact", () => {
  function countAppointments(appointments: number) {
    mocks.appointmentCount.mockImplementation(
      async ({ where }: { where: { businessId?: { not?: string } } }) =>
        where.businessId?.not ? 0 : appointments,
    );
  }

  it("no borra un contacto de otro negocio", async () => {
    mocks.contactFindFirst.mockResolvedValue(null);

    const result = await deleteContact({
      businessId: BUSINESS,
      contactId: "contact_ajeno",
      actorName: "Ana",
    });

    expect(result).toEqual({ ok: false, error: "Contacto no encontrado." });
    expect(mocks.conversationDeleteMany).not.toHaveBeenCalled();
    expect(mocks.contactDelete).not.toHaveBeenCalled();
  });

  it("borra conversaciones, contacto y deja Activity con el alcance", async () => {
    mocks.contactFindFirst.mockResolvedValue({
      ...contactFixture(),
      conversations: [
        { id: "conv_1", businessId: BUSINESS },
        { id: "conv_2", businessId: BUSINESS },
      ],
    });
    countAppointments(1);
    mocks.messageCount.mockResolvedValue(14);

    const result = await deleteContact({
      businessId: BUSINESS,
      contactId: "contact_1",
      actorName: "Ana",
    });

    expect(result).toEqual({
      ok: true,
      deleted: { conversations: 2, messages: 14, appointments: 1 },
    });
    expect(mocks.conversationDeleteMany).toHaveBeenCalledWith({
      where: { contactId: "contact_1", businessId: BUSINESS },
    });
    expect(mocks.contactDelete).toHaveBeenCalledWith({ where: { id: "contact_1" } });
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "CONTACT_DELETED",
        summary: expect.stringContaining("2 conversaciones, 14 mensajes, 1 cita"),
      }),
    );
  });

  it("cancela los eventos de Calendar antes de borrar", async () => {
    mocks.contactFindFirst.mockResolvedValue({
      ...contactFixture(),
      conversations: [{ id: "conv_1", businessId: BUSINESS }],
    });
    countAppointments(1);
    mocks.appointmentFindMany.mockResolvedValue([
      { id: "appt_1", businessId: BUSINESS, googleEventId: "evt_1", iCalUID: "ical_1" },
    ]);
    mocks.businessFindMany.mockResolvedValue([
      { id: BUSINESS, safeMode: false, oauthAccount: { id: "oauth_1" } },
    ]);

    const result = await deleteContact({
      businessId: BUSINESS,
      contactId: "contact_1",
      actorName: "Ana",
    });

    expect(result.ok).toBe(true);
    expect(mocks.cancelEvent).toHaveBeenCalledWith({
      businessId: BUSINESS,
      googleEventId: "evt_1",
      iCalUID: "ical_1",
    });
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        summary: expect.stringContaining("1 evento de Calendar cancelado"),
      }),
    );
  });

  it("omite Calendar en modo seguro", async () => {
    mocks.contactFindFirst.mockResolvedValue({
      ...contactFixture(),
      conversations: [{ id: "conv_1", businessId: BUSINESS }],
    });
    countAppointments(1);
    mocks.appointmentFindMany.mockResolvedValue([
      { id: "appt_1", businessId: BUSINESS, googleEventId: "evt_1", iCalUID: "ical_1" },
    ]);
    mocks.businessFindMany.mockResolvedValue([
      { id: BUSINESS, safeMode: true, oauthAccount: { id: "oauth_1" } },
    ]);

    const result = await deleteContact({
      businessId: BUSINESS,
      contactId: "contact_1",
      actorName: "Ana",
    });

    expect(result.ok).toBe(true);
    expect(mocks.cancelEvent).not.toHaveBeenCalled();
    expect(mocks.recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        summary: expect.stringContaining("1 evento omitido por modo seguro"),
      }),
    );
  });

  it("se niega a borrar si el contacto está vinculado a otro negocio", async () => {
    mocks.contactFindFirst.mockResolvedValue({
      ...contactFixture(),
      conversations: [{ id: "conv_ajena", businessId: "biz_2" }],
    });
    mocks.appointmentCount.mockImplementation(
      async ({ where }: { where: { businessId?: { not?: string } } }) =>
        where.businessId?.not ? 0 : 1,
    );

    const result = await deleteContact({
      businessId: BUSINESS,
      contactId: "contact_1",
      actorName: "Ana",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("otro negocio");
    expect(mocks.conversationDeleteMany).not.toHaveBeenCalled();
    expect(mocks.contactDelete).not.toHaveBeenCalled();
  });
});
