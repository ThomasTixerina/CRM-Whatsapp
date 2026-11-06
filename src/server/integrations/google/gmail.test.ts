import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildAppointmentEmail,
  buildRawMessage,
  buildTestEmail,
  formatEmailDate,
  sendGmailMessage,
} from "./gmail";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function decodeRaw(raw: string): string {
  return Buffer.from(raw, "base64url").toString("utf8");
}

const baseEmail = {
  businessName: "Clínica Sonrisa",
  businessAddress: "Av. Reforma 123, CDMX",
  businessPhone: "+52 55 1234 5678",
  timezone: "America/Mexico_City",
  contactName: "Ana Pérez",
  serviceName: "Limpieza dental",
  startAt: new Date("2026-11-10T16:00:00.000Z"),
  previousStartAt: new Date("2026-11-09T16:00:00.000Z"),
};

describe("buildAppointmentEmail", () => {
  it("arma la confirmación con servicio, fecha, dirección y WhatsApp", () => {
    const email = buildAppointmentEmail({ ...baseEmail, kind: "appointment.confirmed" });

    expect(email.subject).toContain("Cita confirmada");
    expect(email.subject).toContain("Limpieza dental");
    expect(email.text).toContain("Ana Pérez");
    expect(email.text).toContain("Limpieza dental");
    expect(email.text).toContain("Av. Reforma 123");
    expect(email.text).toContain("+52 55 1234 5678");
    expect(email.text).toContain("2026");
    expect(email.html).toContain("Limpieza dental");
  });

  it("arma la cancelación sin mostrar el motivo interno", () => {
    const email = buildAppointmentEmail({ ...baseEmail, kind: "appointment.cancelled" });

    expect(email.subject).toContain("Cita cancelada");
    expect(email.text).toContain("fue cancelada");
    expect(email.text).not.toContain("Cancelada desde el panel");
  });

  it("arma la reprogramación con la fecha anterior y la nueva", () => {
    const email = buildAppointmentEmail({ ...baseEmail, kind: "appointment.rescheduled" });

    expect(email.subject).toContain("Cita reprogramada");
    expect(email.text).toContain("Antes:");
    expect(email.text).toContain("Ahora:");
    expect(email.text).toContain("2026");
  });

  it("usa un cierre genérico cuando el negocio no tiene teléfono", () => {
    const email = buildAppointmentEmail({
      ...baseEmail,
      businessPhone: "",
      kind: "appointment.confirmed",
    });

    expect(email.text).toContain("respóndenos por WhatsApp");
    expect(email.text).not.toContain("WhatsApp:");
  });
});

describe("formatEmailDate", () => {
  it("formatea en la zona del negocio", () => {
    const value = formatEmailDate(new Date("2026-11-10T16:00:00.000Z"), "America/Mexico_City");
    expect(value).toContain("2026");
    expect(value).toContain("10:00");
  });
});

describe("buildRawMessage", () => {
  it("genera multipart/alternative en base64url", () => {
    const content = buildTestEmail({ businessName: "Clínica Sonrisa" });
    const result = buildRawMessage({
      fromName: "Clínica Sonrisa",
      fromEmail: "clinica@example.com",
      toName: "Ana",
      toEmail: "ana@example.com",
      subject: content.subject,
      text: content.text,
      html: content.html,
      date: new Date("2026-11-06T12:00:00.000Z"),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const raw = decodeRaw(result.raw);
    expect(raw).toContain("From: =?UTF-8?B?");
    expect(raw).toContain("<clinica@example.com>");
    expect(raw).toContain('To: "Ana" <ana@example.com>');
    expect(raw).toContain("MIME-Version: 1.0");
    expect(raw).toContain('Content-Type: multipart/alternative; boundary="atiende-alt-boundary"');
    expect(raw).toContain("Content-Type: text/plain");
    expect(raw).toContain("Content-Type: text/html");
    expect(raw).toContain("Date: Fri, 06 Nov 2026 12:00:00 GMT");

    const textPart = Buffer.from(content.text, "utf8").toString("base64");
    expect(raw).toContain(textPart.slice(0, 40));
  });

  it("codifica el asunto con acentos y evita inyección de cabeceras", () => {
    const result = buildRawMessage({
      fromName: "Clínica\r\nBcc: evil@example.com",
      fromEmail: "clinica@example.com",
      toName: "Ana",
      toEmail: "ana@example.com",
      subject: "Confirmación de cita",
      text: "Hola",
      html: "<p>Hola</p>",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const raw = decodeRaw(result.raw);
    expect(raw).toContain("Subject: =?UTF-8?B?");
    expect(raw).not.toContain("\r\nBcc:");
  });

  it("rechaza un destinatario inválido", () => {
    const result = buildRawMessage({
      fromName: "Clínica",
      fromEmail: "clinica@example.com",
      toName: "Ana",
      toEmail: "ana@",
      subject: "Hola",
      text: "Hola",
      html: "<p>Hola</p>",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("destinatario");
  });
});

describe("sendGmailMessage", () => {
  it("envía el mensaje y devuelve el id", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: "msg_1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendGmailMessage("token", "cmF3");

    expect(result).toEqual({ ok: true, messageId: "msg_1" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/gmail/v1/users/me/messages/send");
    expect(JSON.parse(String(init.body))).toEqual({ raw: "cmF3" });
  });

  it("trata un 403 de scope como fallo permanente y accionable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { errors: [{ reason: "insufficientPermissions" }] } }), {
          status: 403,
        }),
      ),
    );

    const result = await sendGmailMessage("token", "cmF3");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.retryable).toBe(false);
    expect(result.responseStatus).toBe(403);
    expect(result.error).toContain("gmail.send");
  });

  it("reintenta un 429 y respeta Retry-After", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("rate limited", {
          status: 429,
          headers: { "Retry-After": "120" },
        }),
      ),
    );

    const result = await sendGmailMessage("token", "cmF3");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.retryable).toBe(true);
    expect(result.retryAfterMs).toBe(120_000);
  });

  it("reintenta un 5xx", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 503 })),
    );

    const result = await sendGmailMessage("token", "cmF3");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.retryable).toBe(true);
  });

  it("trata un 403 de cuota como reintentable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { errors: [{ reason: "userRateLimitExceeded" }] } }), {
          status: 403,
        }),
      ),
    );

    const result = await sendGmailMessage("token", "cmF3");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.retryable).toBe(true);
  });

  it("convierte un fallo de red en reintentable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("sin red");
      }),
    );

    const result = await sendGmailMessage("token", "cmF3");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.retryable).toBe(true);
    expect(result.error).toContain("sin red");
  });
});
