import type { AppointmentEventType } from "@/server/integrations/events";

// Gmail API (propuesta 0005): construcción del mensaje MIME y envío por
// `users.messages.send`. Nunca se registra el cuerpo del correo ni los tokens.
// El remitente es la cuenta de Google conectada; el nombre visible sale de la
// configuración del negocio.

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RETRY_AFTER_MS = 60 * 60 * 1000;

export type GmailSendResult =
  | { ok: true; messageId: string }
  | {
      ok: false;
      error: string;
      retryable: boolean;
      responseStatus?: number;
      retryAfterMs?: number;
    };

export type GmailMessageInput = {
  fromName: string;
  fromEmail: string;
  toName: string;
  toEmail: string;
  subject: string;
  text: string;
  html: string;
  date?: Date;
};

export type AppointmentEmailInput = {
  kind: AppointmentEventType;
  businessName: string;
  businessAddress: string;
  businessPhone: string;
  timezone: string;
  contactName: string;
  serviceName: string | null;
  startAt: Date;
  previousStartAt?: Date | null;
};

export type EmailContent = {
  subject: string;
  text: string;
  html: string;
};

function sanitizeHeader(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function isValidEmail(value: string): boolean {
  return (
    value.length > 3 &&
    !/[\r\n]/.test(value) &&
    /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value)
  );
}

function encodeHeader(value: string): string {
  const safe = sanitizeHeader(value);
  if (/^[\x20-\x7e]*$/.test(safe)) return safe;
  return `=?UTF-8?B?${Buffer.from(safe, "utf8").toString("base64")}?=`;
}

function formatAddress(name: string, email: string): string {
  const safeName = sanitizeHeader(name).replace(/["\\]/g, "").trim();
  if (!safeName) return email;
  const encoded = encodeHeader(safeName);
  return encoded.startsWith("=?") ? `${encoded} <${email}>` : `"${encoded}" <${email}>`;
}

function wrap76(value: string): string {
  return value.replace(/(.{76})/g, "$1\r\n");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function capitalize(value: string): string {
  return value.length > 0 ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export function formatEmailDate(date: Date, timezone: string): string {
  return capitalize(
    new Intl.DateTimeFormat("es-MX", {
      timeZone: timezone,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(date),
  );
}

/**
 * Construye el mensaje RFC 2822 en base64url. Usa multipart/alternative con
 * texto plano y HTML simple; sin adjuntos ni ICS (fuera de alcance v1).
 */
export function buildRawMessage(
  input: GmailMessageInput,
): { ok: true; raw: string } | { ok: false; error: string } {
  const fromEmail = input.fromEmail.trim();
  const toEmail = input.toEmail.trim();
  if (!isValidEmail(fromEmail)) {
    return { ok: false, error: "La cuenta de Google no tiene un correo válido." };
  }
  if (!isValidEmail(toEmail)) {
    return { ok: false, error: "El destinatario no tiene un correo válido." };
  }

  const boundary = "atiende-alt-boundary";
  const textB64 = wrap76(Buffer.from(input.text, "utf8").toString("base64"));
  const htmlB64 = wrap76(Buffer.from(input.html, "utf8").toString("base64"));
  const raw = [
    `From: ${formatAddress(input.fromName, fromEmail)}`,
    `To: ${formatAddress(input.toName, toEmail)}`,
    `Subject: ${encodeHeader(input.subject)}`,
    `Date: ${(input.date ?? new Date()).toUTCString()}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    textB64,
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    htmlB64,
    `--${boundary}--`,
    "",
  ].join("\r\n");

  return { ok: true, raw: Buffer.from(raw, "utf8").toString("base64url") };
}

function closingLines(input: AppointmentEmailInput): string[] {
  const lines: string[] = [];
  if (input.businessAddress.trim()) lines.push(`Dirección: ${input.businessAddress.trim()}`);
  if (input.businessPhone.trim()) lines.push(`WhatsApp: ${input.businessPhone.trim()}`);
  return lines;
}

function htmlShell(input: AppointmentEmailInput, body: string[]): string {
  const paragraphs = body
    .map((line) => (line ? `<p style="margin:0 0 12px">${escapeHtml(line)}</p>` : ""))
    .join("");
  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2937;max-width:560px">',
    paragraphs,
    input.businessAddress.trim()
      ? `<p style="margin:16px 0 0;color:#6b7280;font-size:13px">${escapeHtml(input.businessAddress.trim())}</p>`
      : "",
    input.businessPhone.trim()
      ? `<p style="margin:4px 0 0;color:#6b7280;font-size:13px">WhatsApp: ${escapeHtml(input.businessPhone.trim())}</p>`
      : "",
    "</div>",
  ].join("");
}

/** Plantillas de confirmación, cancelación y reprogramación. */
export function buildAppointmentEmail(input: AppointmentEmailInput): EmailContent {
  const business = input.businessName.trim() || "la clínica";
  const patient = input.contactName.trim() || "paciente";
  const service = input.serviceName?.trim() || "tu cita";
  const when = formatEmailDate(input.startAt, input.timezone);
  const previous =
    input.previousStartAt && !Number.isNaN(input.previousStartAt.getTime())
      ? formatEmailDate(input.previousStartAt, input.timezone)
      : null;
  const details = [`Servicio: ${service}`];
  const closing = closingLines(input);
  const reply = input.businessPhone.trim()
    ? `Si necesitas cambiarla o cancelarla, respóndenos por WhatsApp al ${input.businessPhone.trim()}.`
    : "Si necesitas cambiarla o cancelarla, respóndenos por WhatsApp.";

  let subject: string;
  let headline: string;
  let whenLabel: string;
  let textLines: string[];
  let htmlLines: string[];

  if (input.kind === "appointment.cancelled") {
    subject = `Cita cancelada: ${service} - ${business}`;
    headline = `Tu cita en ${business} fue cancelada.`;
    whenLabel = "Fecha original";
    textLines = [
      `Hola ${patient}:`,
      headline,
      ...details,
      `${whenLabel}: ${when}`,
      ...closing,
      "Si quieres reprogramarla, respóndenos por WhatsApp y con gusto te ayudamos.",
      `Un saludo,\n${business}`,
    ];
    htmlLines = [
      `Hola ${patient}:`,
      headline,
      ...details,
      `${whenLabel}: ${when}`,
      ...closing,
      "Si quieres reprogramarla, respóndenos por WhatsApp y con gusto te ayudamos.",
      business,
    ];
  } else if (input.kind === "appointment.rescheduled") {
    subject = `Cita reprogramada: ${service} - ${business}`;
    headline = `Tu cita en ${business} cambió de horario.`;
    textLines = [
      `Hola ${patient}:`,
      headline,
      ...details,
      ...(previous ? [`Antes: ${previous}`] : []),
      `Ahora: ${when}`,
      ...closing,
      reply,
      `Un saludo,\n${business}`,
    ];
    htmlLines = [
      `Hola ${patient}:`,
      headline,
      ...details,
      ...(previous ? [`Antes: ${previous}`] : []),
      `Ahora: ${when}`,
      ...closing,
      reply,
      business,
    ];
  } else {
    subject = `Cita confirmada: ${service} - ${business}`;
    headline = `Tu cita en ${business} quedó confirmada.`;
    whenLabel = "Fecha y hora";
    textLines = [
      `Hola ${patient}:`,
      headline,
      ...details,
      `${whenLabel}: ${when}`,
      ...closing,
      reply,
      `Un saludo,\n${business}`,
    ];
    htmlLines = [
      `Hola ${patient}:`,
      headline,
      ...details,
      `${whenLabel}: ${when}`,
      ...closing,
      reply,
      business,
    ];
  }

  return {
    subject,
    text: textLines.join("\n\n"),
    html: htmlShell(input, htmlLines),
  };
}

export function buildTestEmail(input: { businessName: string }): EmailContent {
  const business = input.businessName.trim() || "Atiende";
  return {
    subject: "Correo de prueba de Atiende",
    text: [
      "Este es un correo de prueba enviado desde Atiende.",
      `Si lo recibiste, la configuración de Gmail de ${business} funciona.`,
      `Un saludo,\n${business}`,
    ].join("\n\n"),
    html: [
      '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2937;max-width:560px">',
      "<p>Este es un correo de prueba enviado desde Atiende.</p>",
      `<p>Si lo recibiste, la configuración de Gmail de ${escapeHtml(business)} funciona.</p>`,
      `<p style="color:#6b7280;font-size:13px">${escapeHtml(business)}</p>`,
      "</div>",
    ].join(""),
  };
}

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  }
  const timestamp = Date.parse(value);
  if (!Number.isNaN(timestamp)) {
    return Math.max(0, Math.min(timestamp - Date.now(), MAX_RETRY_AFTER_MS));
  }
  return undefined;
}

/**
 * Envía un mensaje ya codificado. Clasifica el fallo para que el worker sepa
 * si reintentar: 403 de scope y 4xx de datos no; 429, 5xx y red sí.
 */
export async function sendGmailMessage(
  accessToken: string,
  raw: string,
): Promise<GmailSendResult> {
  let res: Response;
  try {
    res = await fetch(GMAIL_API, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return {
      ok: false,
      retryable: true,
      error: `Gmail: ${error instanceof Error ? error.message : "sin conexión"}`,
    };
  }

  if (res.ok) {
    const body = (await res.json().catch(() => ({}))) as { id?: string };
    return { ok: true, messageId: body.id ?? "" };
  }

  const detail = await res.text().catch(() => "");
  const status = res.status;
  const retryAfterMs = parseRetryAfter(res.headers.get("retry-after"));
  const rateLimited403 =
    status === 403 && /rateLimitExceeded|userRateLimitExceeded|quotaExceeded/i.test(detail);
  const retryable = status === 429 || status === 408 || status >= 500 || rateLimited403;
  const error =
    status === 403 && !rateLimited403
      ? "Gmail rechazó el envío por falta de permiso (403). Vuelve a conectar Google en Integraciones para autorizar gmail.send."
      : `Gmail respondió ${status}: ${detail.slice(0, 300)}`;

  return { ok: false, error, retryable, responseStatus: status, retryAfterMs };
}
