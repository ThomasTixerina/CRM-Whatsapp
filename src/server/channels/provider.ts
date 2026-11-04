// Interfaz de proveedor de WhatsApp (ADR-0001). El dominio —contactos,
// conversaciones, turnos, agenda— es idéntico; varía el transporte y lo que
// cada canal permite. Las capacidades adaptan la UI sin bifurcar el código.

export type ProviderId = "ycloud" | "baileys";

export type ProviderCapabilities = {
  id: ProviderId;
  label: string;
  /** Requiere webhook público firmado (YCloud) o entra por socket (Baileys). */
  requiresPublicWebhook: boolean;
  /** Ventana de servicio de 24 h tras el último mensaje entrante (Meta). */
  messagingWindow: boolean;
  supportsTemplates: boolean;
  supportsTyping: boolean;
  supportsQr: boolean;
};

export const YCLOUD_CAPABILITIES: ProviderCapabilities = {
  id: "ycloud",
  label: "YCloud (oficial)",
  requiresPublicWebhook: true,
  messagingWindow: true,
  supportsTemplates: true,
  supportsTyping: true,
  supportsQr: false,
};

export const BAILEYS_CAPABILITIES: ProviderCapabilities = {
  id: "baileys",
  label: "Baileys (pruebas)",
  requiresPublicWebhook: false,
  messagingWindow: false,
  supportsTemplates: false,
  supportsTyping: false,
  supportsQr: true,
};

// Un solo proveedor activo por instalación (ADR-0001): YCloud por defecto,
// Baileys solo si la bandera está encendida (apagada en producción).
export function activeProviderId(): ProviderId {
  return process.env.WHATSAPP_BAILEYS_ENABLED === "true" ? "baileys" : "ycloud";
}

export function activeCapabilities(): ProviderCapabilities {
  return activeProviderId() === "baileys" ? BAILEYS_CAPABILITIES : YCLOUD_CAPABILITIES;
}

// Mensaje entrante normalizado a una forma común, independiente del proveedor.
// `messageKey` es el identificador estable del mensaje para deduplicar.
export type NormalizedInbound = {
  messageKey: string;
  fromPhone: string;
  toPhone: string;
  text: string;
  contactName?: string;
};

// --- Salida ---

// Mensaje libre: solo válido dentro de la ventana de servicio de 24 h.
export type OutboundText = {
  kind: "text";
  to: string;
  body: string;
  /** Correlación con nuestro registro; YCloud lo devuelve en los webhooks. */
  externalId?: string;
};

// Plantilla aprobada: único camino para iniciar conversación o escribir fuera
// de la ventana de 24 h.
export type OutboundTemplate = {
  kind: "template";
  to: string;
  name: string;
  language: string;
  /** Parámetros de cuerpo en orden ({{1}}, {{2}}, …). */
  parameters?: string[];
  externalId?: string;
};

export type OutboundMessage = OutboundText | OutboundTemplate;

// Resultado tipado de un envío. `retryable` decide si el job vuelve a la cola.
export type SendOutcome =
  | { ok: true; providerMessageId: string; providerStatus: string }
  | { ok: false; error: string; retryable: boolean };
