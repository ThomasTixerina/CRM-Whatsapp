import { envConfig } from "@/lib/config";
import { log } from "@/lib/log";
import {
  normalizeYCloudDelivery,
  normalizeYCloudInbound,
  verifyYCloudSignature,
  type YCloudEvent,
} from "@/server/channels/ycloud";
import { ingestInboundMessage } from "@/server/channels/ingest";
import { applyDeliveryUpdate } from "@/server/channels/outbound";
import { activeProviderId } from "@/server/channels/provider";

// Receptor del webhook de YCloud. Verifica la firma, normaliza el evento y lo
// ingesta de forma durable. Devuelve 2xx solo tras persistir; ante fallo durable
// devuelve 503 para que YCloud reintente.

export async function POST(request: Request): Promise<Response> {
  // Un solo proveedor activo por instalación (ADR-0001). Con Baileys encendido
  // este webhook no debe ingestar: duplicaría conversaciones del mismo número.
  if (activeProviderId() === "baileys") {
    return new Response("provider inactive", { status: 200 });
  }

  const secret = envConfig().YCLOUD_WEBHOOK_SECRET;
  if (!secret) {
    // Canal no configurado todavía: fallo durable para reintentar más tarde.
    return new Response("not configured", { status: 503 });
  }

  const raw = Buffer.from(await request.arrayBuffer());
  const header = request.headers.get("YCloud-Signature");

  if (!verifyYCloudSignature(raw, header, secret)) {
    return new Response("unauthorized", { status: 401 });
  }

  let event: unknown;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    return new Response("bad request", { status: 400 });
  }

  const normalized = normalizeYCloudInbound(event as YCloudEvent);
  if (!normalized) {
    // Estados de entrega de nuestros mensajes salientes.
    const delivery = normalizeYCloudDelivery(event as YCloudEvent);
    if (delivery) {
      try {
        await applyDeliveryUpdate(delivery);
        return new Response(null, { status: 204 });
      } catch (error) {
        log.error(
          { error: error instanceof Error ? error.message : String(error) },
          "actualización de entrega falló",
        );
        return new Response("storage error", { status: 503 });
      }
    }

    // Tipo que no atendemos (eco, grupo, media…): aceptar sin procesar.
    return new Response(null, { status: 204 });
  }

  try {
    await ingestInboundMessage(normalized);
    return new Response(null, { status: 204 });
  } catch (error) {
    log.error(
      { error: error instanceof Error ? error.message : String(error) },
      "ingesta de webhook falló",
    );
    return new Response("storage error", { status: 503 });
  }
}
