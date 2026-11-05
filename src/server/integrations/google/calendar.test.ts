import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildEventResource,
  cancelEvent,
  insertEvent,
  queryFreeBusy,
  updateAppointmentEventTime,
} from "./calendar";

const wrapperMocks = vi.hoisted(() => ({
  appointmentFindUnique: vi.fn(),
  appointmentUpdate: vi.fn(),
  loadAccessToken: vi.fn(),
}));

vi.mock("@/lib/prisma-client", () => ({
  prisma: {
    appointment: {
      findUnique: wrapperMocks.appointmentFindUnique,
      update: wrapperMocks.appointmentUpdate,
    },
  },
}));

vi.mock("@/server/integrations/google/oauth", () => ({
  loadAccessToken: wrapperMocks.loadAccessToken,
}));

const eventInput = {
  iCalUID: "atiende-draft123",
  summary: "Cita: Limpieza",
  description: "Cliente: Paco",
  startAt: new Date("2026-11-02T10:00:00Z"),
  endAt: new Date("2026-11-02T10:45:00Z"),
  timezone: "America/Mexico_City",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildEventResource", () => {
  it("incluye el iCalUID determinístico y la zona del negocio", () => {
    const resource = buildEventResource(eventInput);
    expect(resource.iCalUID).toBe("atiende-draft123");
    expect(resource.start).toEqual({
      dateTime: "2026-11-02T10:00:00.000Z",
      timeZone: "America/Mexico_City",
    });
    expect(resource.end).toEqual({
      dateTime: "2026-11-02T10:45:00.000Z",
      timeZone: "America/Mexico_City",
    });
  });
});

describe("insertEvent", () => {
  it("crea el evento y devuelve su id", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      jsonResponse({ id: "evt_1" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await insertEvent("token", "primary", eventInput);

    expect(result).toEqual({ ok: true, eventId: "evt_1", created: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/calendars/primary/events");
    expect(init?.method).toBe("POST");
    const body = JSON.parse(String(init?.body)) as { iCalUID: string };
    expect(body.iCalUID).toBe("atiende-draft123");
  });

  it("ante un 409 recupera el evento existente sin duplicar (criterio 7)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("conflict", { status: 409 }))
      .mockResolvedValueOnce(jsonResponse({ items: [{ id: "evt_existing" }] }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await insertEvent("token", "primary", eventInput);

    expect(result).toEqual({ ok: true, eventId: "evt_existing", created: false });
    expect(String(fetchMock.mock.calls[1][0])).toContain("iCalUID=atiende-draft123");
  });

  it("propaga el error de Google", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));

    const result = await insertEvent("token", "primary", eventInput);

    expect(result.ok).toBe(false);
  });

  it("devuelve error tipado si la red falla (no lanza)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("fetch failed");
      }),
    );

    const result = await insertEvent("token", "primary", eventInput);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Google Calendar");
  });
});

describe("cancelEvent", () => {
  it("acepta 404 como evento ya cancelado", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));

    await expect(cancelEvent("token", "primary", "evt_1")).resolves.toEqual({ ok: true });
  });

  it("cancela con DELETE y reporta errores", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("denied", { status: 403 })));

    const result = await cancelEvent("token", "primary", "evt_1");

    expect(result.ok).toBe(false);
  });
});

describe("queryFreeBusy", () => {
  const range = {
    calendarId: "primary",
    timeMin: new Date("2026-11-02T00:00:00Z"),
    timeMax: new Date("2026-11-03T00:00:00Z"),
    timezone: "UTC",
  };

  it("mapea los intervalos ocupados", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          calendars: {
            primary: {
              busy: [{ start: "2026-11-02T10:00:00Z", end: "2026-11-02T11:00:00Z" }],
            },
          },
        }),
      ),
    );

    const result = await queryFreeBusy("token", range);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.busy).toHaveLength(1);
      expect(result.busy[0].startAt.toISOString()).toBe("2026-11-02T10:00:00.000Z");
      expect(result.busy[0].endAt.toISOString()).toBe("2026-11-02T11:00:00.000Z");
    }
  });

  it("falla si el calendario reporta errores", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ calendars: { primary: { errors: [{ reason: "notFound" }] } } }),
      ),
    );

    const result = await queryFreeBusy("token", range);

    expect(result.ok).toBe(false);
  });

  it("devuelve error tipado si la red falla (no lanza)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("fetch failed");
      }),
    );

    const result = await queryFreeBusy("token", range);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Google FreeBusy");
  });
});

describe("updateAppointmentEventTime", () => {
  const appointment = {
    id: "appt_1",
    businessId: "biz_1",
    googleEventId: "evt_1",
    iCalUID: "ical_1",
    startAt: new Date("2026-11-06T17:00:00Z"),
    endAt: new Date("2026-11-06T17:30:00Z"),
    business: {
      id: "biz_1",
      name: "Corpo Dental",
      timezone: "America/Mexico_City",
      safeMode: false,
    },
    contact: { name: "Paco", phone: "+5215511111111" },
    service: { name: "Limpieza dental" },
  };

  beforeEach(() => {
    wrapperMocks.appointmentFindUnique.mockReset();
    wrapperMocks.appointmentUpdate.mockReset();
    wrapperMocks.loadAccessToken.mockReset();
  });

  it("mueve el evento existente con PATCH y conserva su id", async () => {
    wrapperMocks.appointmentFindUnique.mockResolvedValue(appointment);
    wrapperMocks.loadAccessToken.mockResolvedValue({ ok: true, accessToken: "token" });
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) => jsonResponse({ id: "evt_1" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await updateAppointmentEventTime("appt_1");

    expect(result).toEqual({ ok: true, eventId: "evt_1", created: false });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/calendars/primary/events/evt_1?sendUpdates=none");
    expect(init?.method).toBe("PATCH");
    const body = JSON.parse(String(init?.body)) as {
      summary: string;
      description: string;
      start: { dateTime: string; timeZone: string };
      end: { dateTime: string; timeZone: string };
    };
    expect(body.summary).toBe("Cita: Limpieza dental");
    expect(body.description).toContain("Cliente: Paco · +5215511111111");
    expect(body.description).toContain("Servicio: Limpieza dental");
    expect(body.start).toEqual({
      dateTime: "2026-11-06T17:00:00.000Z",
      timeZone: "America/Mexico_City",
    });
    expect(body.end).toEqual({
      dateTime: "2026-11-06T17:30:00.000Z",
      timeZone: "America/Mexico_City",
    });
  });

  it("devuelve error tipado si Google rechaza el PATCH", async () => {
    wrapperMocks.appointmentFindUnique.mockResolvedValue(appointment);
    wrapperMocks.loadAccessToken.mockResolvedValue({ ok: true, accessToken: "token" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("denied", { status: 403 })));

    const result = await updateAppointmentEventTime("appt_1");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Google Calendar");
  });
});
