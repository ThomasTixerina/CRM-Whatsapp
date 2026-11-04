import { createHmac, timingSafeEqual } from "node:crypto";
import type { NormalizedInbound, OutboundMessage, SendOutcome } from "./provider";

// Adaptador YCloud (proveedor oficial, ADR-0001). Aquí viven la verificación de
// firma del webhook, el parseo de eventos entrantes/estados y el envío saliente
// por la API de mensajes.

export const YCLOUD_MESSAGES_URL = "https://api.ycloud.com/v2/whatsapp/messages";

// Formato de la cabecera: `YCloud-Signature: t=TIMESTAMP,s=SIGNATURE_HEX`.
// Se calcula HMAC-SHA256 sobre `timestamp + "." + rawBody` con el secreto del
// endpoint, y se compara en tiempo constante. Tolerancia de 300 s anti-replay.
export function verifyYCloudSignature(
  rawBody: Buffer,
  header: string | null,
  secret: string,
  now = Date.now(),
): boolean {
  if (!rawBody.length || !header || !secret) return false;

  const fields = header.split(",").map((part) => part.trim().split("="));
  const timestamps = fields.filter(([key]) => key === "t").map(([, value]) => value);
  const signatures = fields.filter(([key]) => key === "s").map(([, value]) => value);

  if (timestamps.length !== 1 || !/^\d+$/.test(timestamps[0]!)) return false;
  const timestamp = timestamps[0]!;
  if (Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) return false;

  const expected = createHmac("sha256", secret).update(timestamp + ".").update(rawBody).digest();

  return signatures.some(
    (sig) =>
      typeof sig === "string" &&
      /^[a-fA-F0-9]{64}$/.test(sig) &&
      timingSafeEqual(expected, Buffer.from(sig, "hex")),
  );
}

type YCloudEvent = {
  type?: string;
  whatsappInboundMessage?: {
    id?: string;
    wamid?: string;
    from?: string;
    to?: string;
    type?: string;
    text?: { body?: string };
    customerProfile?: { name?: string };
    groupId?: string;
  };
  whatsappMessage?: {
    id?: string;
    wamid?: string;
    status?: string;
    errorCode?: string;
    errorMessage?: string;
    externalId?: string;
  };
};

export type { YCloudEvent };

// Convierte un evento `whatsapp.inbound_message.received` en la forma común.
// Devuelve null para tipos que no atendemos (estados, ecos, grupos, media…).
export function normalizeYCloudInbound(event: YCloudEvent): NormalizedInbound | null {
  if (event.type !== "whatsapp.inbound_message.received") return null;
  const m = event.whatsappInboundMessage;
  if (!m) return null;
  if (m.groupId) return null; // no atendemos mensajes de grupo
  if (m.type !== "text") return null; // solo texto en esta fase

  const text = m.text?.body?.trim();
  if (!text) return null;

  // `wamid` es el identificador estable de Meta para el mensaje; `id` como respaldo.
  const messageKey = m.wamid ?? m.id;
  if (!messageKey || !m.from || !m.to) return null;

  return {
    messageKey,
    fromPhone: m.from,
    toPhone: m.to,
    text,
    contactName: m.customerProfile?.name,
  };
}

// --- Salida ---

function ycloudErrorDetail(json: unknown, status: number): string {
  const body = json as
    | {
        message?: unknown;
        errorMessage?: unknown;
        error?: { message?: unknown };
        whatsappApiError?: { message?: unknown };
      }
    | null;
  const candidates = [
    body?.message,
    body?.errorMessage,
    body?.error?.message,
    body?.whatsappApiError?.message,
  ];
  const detail = candidates.find((value) => typeof value === "string" && value.trim().length > 0);
  return typeof detail === "string" ? detail.slice(0, 300) : `YCloud respondió ${status}.`;
}

// Envía un texto libre o una plantilla aprobada. Nunca lanza: devuelve un
// resultado tipado para que la cola decida si reintenta (red, 429, 5xx) o si el
// error es definitivo (número inválido, plantilla inexistente, 4xx).
export async function sendYCloudMessage(input: {
  apiKey: string;
  from: string;
  message: OutboundMessage;
}): Promise<SendOutcome> {
  const { message } = input;
  const payload: Record<string, unknown> = {
    from: input.from,
    to: message.to,
    type: message.kind === "text" ? "text" : "template",
  };
  if (message.externalId) payload.externalId = message.externalId;

  if (message.kind === "text") {
    payload.text = { body: message.body };
  } else {
    const template: Record<string, unknown> = {
      name: message.name,
      language: { code: message.language },
    };
    if (message.parameters && message.parameters.length > 0) {
      template.components = [
        {
          type: "body",
          parameters: message.parameters.map((text) => ({ type: "text", text })),
        },
      ];
    }
    payload.template = template;
  }

  const res = await fetch(YCLOUD_MESSAGES_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": input.apiKey },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);

  if (!res) {
    return { ok: false, error: "No se pudo conectar con YCloud.", retryable: true };
  }

  const json = (await res.json().catch(() => null)) as
    | { id?: string; status?: string; message?: string; errorMessage?: string }
    | null;

  if (!res.ok) {
    return {
      ok: false,
      error: ycloudErrorDetail(json, res.status),
      retryable: res.status === 408 || res.status === 429 || res.status >= 500,
    };
  }

  if (!json?.id) {
    return {
      ok: false,
      error: "YCloud aceptó la petición pero no devolvió el id del mensaje.",
      retryable: false,
    };
  }

  return { ok: true, providerMessageId: json.id, providerStatus: json.status ?? "accepted" };
}

// --- Estados de entrega ---

export type YCloudDeliveryUpdate = {
  providerMessageId: string;
  status: "SENT" | "FAILED";
  error?: string;
};

// Traduce `whatsapp.message.updated` a nuestro estado local. `accepted` no
// cambia nada (el mensaje sigue PENDING); `sent`, `delivered` y `read` cuentan
// como entregados; `failed` guarda el motivo reportado.
export function normalizeYCloudDelivery(event: YCloudEvent): YCloudDeliveryUpdate | null {
  if (event.type !== "whatsapp.message.updated") return null;
  const m = event.whatsappMessage;
  if (!m?.id || !m.status) return null;

  if (m.status === "failed") {
    const reason = [m.errorCode, m.errorMessage].filter(Boolean).join(" · ");
    return {
      providerMessageId: m.id,
      status: "FAILED",
      error: reason || "YCloud reportó un fallo de entrega.",
    };
  }
  if (m.status === "sent" || m.status === "delivered" || m.status === "read") {
    return { providerMessageId: m.id, status: "SENT" };
  }
  return null;
}
