import type { NormalizedInbound } from "./provider";

// Baileys es el canal de pruebas (ADR-0001): conexión no oficial por socket,
// sin ventana de 24 h ni plantillas. Este módulo solo normaliza el formato de
// Baileys a la forma común; el socket vive en `baileys-connector.ts`.

type BaileysMessage = {
  key?: {
    id?: string;
    remoteJid?: string;
    fromMe?: boolean;
    /** JID con teléfono real cuando WhatsApp entrega la conversación por LID. */
    senderPn?: string;
  };
  message?: { conversation?: string; extendedTextMessage?: { text?: string } };
  pushName?: string;
};

// JIDs que no son personas: grupos, estados y canales.
const NON_USER_SUFFIXES = ["@g.us", "@broadcast", "@newsletter"];

// Extrae el teléfono de un JID de usuario. Acepta `<número>@s.whatsapp.net`,
// `<número>:<dispositivo>@s.whatsapp.net` y, por si el protocolo entrega el
// atributo sin dominio, un número suelto. Cualquier otro dominio (LID, grupo,
// estado) no es un teléfono y se rechaza.
function phoneDigits(value: string | undefined): string | null {
  if (!value) return null;
  const at = value.indexOf("@");
  if (at >= 0 && !value.endsWith("@s.whatsapp.net")) return null;
  const userPart = (at >= 0 ? value.slice(0, at) : value).split(":")[0] ?? "";
  const digits = userPart.replace(/\D/g, "");
  // E.164 admite entre 8 y 15 dígitos; fuera de ese rango no es un número real
  // y guardarlo crearía un contacto imposible de atender.
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

export function normalizeBaileysInbound(raw: unknown): NormalizedInbound | null {
  const m = raw as BaileysMessage;
  if (!m?.key?.id || !m?.key?.remoteJid || !m?.message) return null;
  if (m.key.fromMe) return null; // ecos de nuestros propios envíos

  const remoteJid = m.key.remoteJid;
  if (NON_USER_SUFFIXES.some((suffix) => remoteJid.endsWith(suffix))) return null;

  // WhatsApp puede direccionar un chat por LID (`<id>@lid`), que no es un
  // teléfono. `senderPn` trae el JID real; sin él no hay forma de responder,
  // así que se descarta en vez de inventar un contacto.
  const digits = phoneDigits(m.key.senderPn) ?? phoneDigits(remoteJid);
  if (!digits) return null;

  const text = m.message.conversation ?? m.message.extendedTextMessage?.text;
  if (!text || !text.trim()) return null;

  // El número se guarda en E.164: sin el `+` la entrega saliente lo rechaza.

  return {
    messageKey: m.key.id,
    fromPhone: `+${digits}`,
    toPhone: "", // en Baileys el destino es el propio número conectado
    text: text.trim(),
    contactName: m.pushName,
  };
}
