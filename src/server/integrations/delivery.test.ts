import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_DELIVERY_ATTEMPTS,
  executeDelivery,
  markDeliveryFailed,
  retryDecision,
  statusForDeliveries,
} from "./delivery";
import type { IntegrationDelivery, IntegrationEvent } from "@/generated/prisma/client";

const prismaMock = vi.hoisted(() => ({
  integrationEvent: { findUnique: vi.fn(), updateMany: vi.fn() },
  integrationDelivery: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  business: { findUnique: vi.fn() },
  contact: { findFirst: vi.fn() },
  conversation: { findFirst: vi.fn() },
}));

const oauthMock = vi.hoisted(() => ({ loadAccessToken: vi.fn() }));
const gmailMock = vi.hoisted(() => ({
  buildAppointmentEmail: vi.fn(),
  buildRawMessage: vi.fn(),
  sendGmailMessage: vi.fn(),
}));
const activityMock = vi.hoisted(() => ({ recordActivity: vi.fn() }));

vi.mock("@/lib/prisma-client", () => ({ prisma: prismaMock }));
vi.mock("@/server/integrations/google/oauth", () => ({
  hasGmailSendScope: (scope: string) =>
    scope.split(/\s+/).includes("https://www.googleapis.com/auth/gmail.send"),
  loadAccessToken: oauthMock.loadAccessToken,
}));
vi.mock("@/server/integrations/google/gmail", () => gmailMock);
vi.mock("@/server/safety/activity", () => activityMock);

const baseDelivery: IntegrationDelivery = {
  id: "d1",
  eventId: "e1",
  businessId: "b1",
  destinationKey: "gmail",
  channel: "GMAIL",
  status: "PROCESSING",
  attempts: 1,
  availableAt: new Date("2026-11-06T12:00:00.000Z"),
  responseStatus: null,
  lastError: null,
  lockedBy: "worker-1",
  lockedAt: new Date("2026-11-06T12:00:00.000Z"),
  deliveredAt: null,
  createdAt: new Date("2026-11-06T12:00:00.000Z"),
  updatedAt: new Date("2026-11-06T12:00:00.000Z"),
};

const baseEvent: IntegrationEvent = {
  id: "e1",
  businessId: "b1",
  type: "appointment.confirmed",
  dedupeKey: "appointment.confirmed:apt1",
  payload: {
    appointmentId: "apt1",
    conversationId: "conv1",
    contactId: "contact1",
    serviceName: "Limpieza",
    startAt: "2026-11-10T16:00:00.000Z",
    endAt: "2026-11-10T17:00:00.000Z",
  },
  status: "PENDING",
  occurredAt: new Date("2026-11-06T12:00:00.000Z"),
  createdAt: new Date("2026-11-06T12:00:00.000Z"),
};

const baseBusiness = {
  name: "Clínica Sonrisa",
  address: "Av. Reforma 123",
  phone: "+52 55 1234 5678",
  timezone: "America/Mexico_City",
  gmailEnabled: true,
  gmailFromName: "",
  oauthAccount: {
    email: "clinica@example.com",
    scope: "openid email https://www.googleapis.com/auth/gmail.send",
  },
};

const baseContact = { name: "Ana", email: "ana@example.com", doNotContact: false };
const baseConversation = { isTest: false };

function lastDeliveryUpdate(): Record<string, unknown> {
  const calls = prismaMock.integrationDelivery.update.mock.calls;
  return calls[calls.length - 1]![0].data as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.integrationEvent.findUnique.mockResolvedValue(baseEvent);
  prismaMock.integrationEvent.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.integrationDelivery.findMany.mockResolvedValue([{ status: "DELIVERED" }]);
  prismaMock.integrationDelivery.findUnique.mockResolvedValue({ status: "PROCESSING" });
  prismaMock.integrationDelivery.update.mockResolvedValue({});
  prismaMock.business.findUnique.mockResolvedValue(baseBusiness);
  prismaMock.contact.findFirst.mockResolvedValue(baseContact);
  prismaMock.conversation.findFirst.mockResolvedValue(baseConversation);
  oauthMock.loadAccessToken.mockResolvedValue({ ok: true, accessToken: "token" });
  gmailMock.buildAppointmentEmail.mockReturnValue({
    subject: "Asunto",
    text: "Texto",
    html: "<p>Texto</p>",
  });
  gmailMock.buildRawMessage.mockReturnValue({ ok: true, raw: "cmF3" });
  gmailMock.sendGmailMessage.mockResolvedValue({ ok: true, messageId: "msg_1" });
  activityMock.recordActivity.mockResolvedValue(undefined);
});

describe("retryDecision", () => {
  it("usa 1 min, 5 min y 30 min en los tres reintentos", () => {
    expect(retryDecision(1, { retryable: true })).toEqual({ action: "retry", delayMs: 60_000 });
    expect(retryDecision(2, { retryable: true })).toEqual({ action: "retry", delayMs: 300_000 });
    expect(retryDecision(3, { retryable: true })).toEqual({ action: "retry", delayMs: 1_800_000 });
  });

  it("falla al llegar al máximo", () => {
    expect(retryDecision(MAX_DELIVERY_ATTEMPTS, { retryable: true })).toEqual({ action: "fail" });
  });

  it("no reintenta un fallo permanente", () => {
    expect(retryDecision(1, { retryable: false })).toEqual({ action: "fail" });
  });

  it("respeta Retry-After y lo limita a una hora", () => {
    expect(retryDecision(1, { retryable: true, retryAfterMs: 5_000 })).toEqual({
      action: "retry",
      delayMs: 5_000,
    });
    expect(
      retryDecision(1, { retryable: true, retryAfterMs: 2 * 60 * 60 * 1000 }),
    ).toEqual({ action: "retry", delayMs: 60 * 60 * 1000 });
  });
});

describe("statusForDeliveries", () => {
  it("resume el estado del evento", () => {
    expect(statusForDeliveries([])).toBe("SKIPPED");
    expect(statusForDeliveries(["PENDING"])).toBe("PENDING");
    expect(statusForDeliveries(["DELIVERED"])).toBe("DELIVERED");
    expect(statusForDeliveries(["SKIPPED"])).toBe("SKIPPED");
    expect(statusForDeliveries(["DELIVERED", "FAILED"])).toBe("PARTIAL");
    expect(statusForDeliveries(["FAILED"])).toBe("FAILED");
  });
});

describe("executeDelivery", () => {
  it("entrega el correo, registra actividad y marca el evento", async () => {
    await executeDelivery({ ...baseDelivery });

    expect(gmailMock.sendGmailMessage).toHaveBeenCalledWith("token", "cmF3");
    expect(lastDeliveryUpdate().status).toBe("DELIVERED");
    expect(lastDeliveryUpdate().lastError).toBeNull();
    expect(activityMock.recordActivity).toHaveBeenCalledTimes(1);
    expect(activityMock.recordActivity.mock.calls[0]![0].kind).toBe("EMAIL_SENT");
    expect(prismaMock.integrationEvent.updateMany).toHaveBeenCalledWith({
      where: { id: "e1" },
      data: { status: "DELIVERED" },
    });
  });

  it("omite el envío si el contacto pidió no ser contactado", async () => {
    prismaMock.contact.findFirst.mockResolvedValue({
      ...baseContact,
      doNotContact: true,
    });

    await executeDelivery({ ...baseDelivery });

    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled();
    expect(lastDeliveryUpdate().status).toBe("SKIPPED");
    expect(activityMock.recordActivity).not.toHaveBeenCalled();
  });

  it("omite el envío si el contacto ya no tiene correo", async () => {
    prismaMock.contact.findFirst.mockResolvedValue({ ...baseContact, email: "" });

    await executeDelivery({ ...baseDelivery });

    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled();
    expect(lastDeliveryUpdate().status).toBe("SKIPPED");
  });

  it("omite el envío si Gmail se apagó después de encolar", async () => {
    prismaMock.business.findUnique.mockResolvedValue({
      ...baseBusiness,
      gmailEnabled: false,
    });

    await executeDelivery({ ...baseDelivery });

    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled();
    expect(lastDeliveryUpdate().status).toBe("SKIPPED");
  });

  it("falla sin reintentar si la cuenta no tiene el scope gmail.send", async () => {
    prismaMock.business.findUnique.mockResolvedValue({
      ...baseBusiness,
      oauthAccount: { email: "clinica@example.com", scope: "openid email" },
    });

    await executeDelivery({ ...baseDelivery });

    expect(gmailMock.sendGmailMessage).not.toHaveBeenCalled();
    expect(lastDeliveryUpdate().status).toBe("FAILED");
    expect(activityMock.recordActivity).toHaveBeenCalledTimes(1);
    expect(activityMock.recordActivity.mock.calls[0]![0].kind).toBe("EMAIL_FAILED");
  });

  it("reintenta un 5xx con el primer backoff", async () => {
    gmailMock.sendGmailMessage.mockResolvedValue({
      ok: false,
      error: "Gmail respondió 503",
      retryable: true,
      responseStatus: 503,
    });

    await executeDelivery({ ...baseDelivery });

    const data = lastDeliveryUpdate();
    expect(data.status).toBe("PENDING");
    const delay = (data.availableAt as Date).getTime() - Date.now();
    expect(delay).toBeGreaterThan(50_000);
    expect(delay).toBeLessThan(70_000);
    expect(activityMock.recordActivity).not.toHaveBeenCalled();
  });

  it("respeta Retry-After en un 429", async () => {
    gmailMock.sendGmailMessage.mockResolvedValue({
      ok: false,
      error: "Gmail respondió 429",
      retryable: true,
      responseStatus: 429,
      retryAfterMs: 120_000,
    });

    await executeDelivery({ ...baseDelivery });

    const data = lastDeliveryUpdate();
    expect(data.status).toBe("PENDING");
    const delay = (data.availableAt as Date).getTime() - Date.now();
    expect(delay).toBeGreaterThan(110_000);
    expect(delay).toBeLessThan(130_000);
  });

  it("falla definitivamente al agotar reintentos y registra INTEGRATION_FAILED", async () => {
    gmailMock.sendGmailMessage.mockResolvedValue({
      ok: false,
      error: "Gmail respondió 503",
      retryable: true,
      responseStatus: 503,
    });

    await executeDelivery({ ...baseDelivery, attempts: MAX_DELIVERY_ATTEMPTS });

    expect(lastDeliveryUpdate().status).toBe("FAILED");
    const kinds = activityMock.recordActivity.mock.calls.map((call) => call[0].kind);
    expect(kinds).toEqual(["EMAIL_FAILED", "INTEGRATION_FAILED"]);
  });

  it("falla sin reintentar un 403 permanente", async () => {
    gmailMock.sendGmailMessage.mockResolvedValue({
      ok: false,
      error: "Gmail rechazó el envío por falta de permiso (403).",
      retryable: false,
      responseStatus: 403,
    });

    await executeDelivery({ ...baseDelivery });

    expect(lastDeliveryUpdate().status).toBe("FAILED");
    expect(activityMock.recordActivity).toHaveBeenCalledTimes(1);
    expect(activityMock.recordActivity.mock.calls[0]![0].kind).toBe("EMAIL_FAILED");
  });

  it("reintenta un fallo de red al cargar el token", async () => {
    oauthMock.loadAccessToken.mockResolvedValue({
      ok: false,
      error: "No se pudo conectar con Google para refrescar el token.",
    });

    await executeDelivery({ ...baseDelivery });

    expect(lastDeliveryUpdate().status).toBe("PENDING");
  });

  it("falla sin reintentar si el token no se puede descifrar", async () => {
    oauthMock.loadAccessToken.mockResolvedValue({
      ok: false,
      error: "No se pudo descifrar el token de Google (¿cambió ENCRYPTION_KEY?).",
    });

    await executeDelivery({ ...baseDelivery });

    expect(lastDeliveryUpdate().status).toBe("FAILED");
  });
});

describe("markDeliveryFailed", () => {
  it("no reencola una entrega que ya se entregó", async () => {
    prismaMock.integrationDelivery.findUnique.mockResolvedValue({ status: "DELIVERED" });

    await markDeliveryFailed({ ...baseDelivery }, new Error("falló el registro posterior"));

    expect(prismaMock.integrationDelivery.update).not.toHaveBeenCalled();
  });

  it("reencola una entrega que falló antes de terminar", async () => {
    await markDeliveryFailed({ ...baseDelivery }, new Error("excepción inesperada"));

    const data = lastDeliveryUpdate();
    expect(data.status).toBe("PENDING");
    expect(data.lastError).toBe("excepción inesperada");
  });
});
