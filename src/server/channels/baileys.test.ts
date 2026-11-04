import { describe, expect, it } from "vitest";
import { normalizeBaileysInbound } from "./baileys";

function message(overrides: Record<string, unknown> = {}) {
  return {
    key: { id: "3EB0ABC123", remoteJid: "5215512345678@s.whatsapp.net" },
    message: { conversation: "  Hola, quiero una cita  " },
    pushName: "Paco",
    ...overrides,
  };
}

describe("normalizeBaileysInbound", () => {
  it("normaliza un mensaje de persona a E.164", () => {
    expect(normalizeBaileysInbound(message())).toEqual({
      messageKey: "3EB0ABC123",
      fromPhone: "+5215512345678",
      toPhone: "",
      text: "Hola, quiero una cita",
      contactName: "Paco",
    });
  });

  it("quita el sufijo de dispositivo del JID", () => {
    const normalized = normalizeBaileysInbound(
      message({ key: { id: "A1", remoteJid: "5215512345678:12@s.whatsapp.net" } }),
    );
    expect(normalized?.fromPhone).toBe("+5215512345678");
  });

  it("usa senderPn cuando el chat llega identificado por LID", () => {
    const normalized = normalizeBaileysInbound(
      message({
        key: {
          id: "A1",
          remoteJid: "123456789012345@lid",
          senderPn: "5215512345678@s.whatsapp.net",
        },
      }),
    );
    expect(normalized?.fromPhone).toBe("+5215512345678");
  });

  it("descarta un LID sin teléfono real", () => {
    expect(
      normalizeBaileysInbound(message({ key: { id: "A1", remoteJid: "123456789012345@lid" } })),
    ).toBeNull();
  });

  it("acepta senderPn sin dominio si es un número plausible", () => {
    const normalized = normalizeBaileysInbound(
      message({
        key: { id: "A1", remoteJid: "123456789012345@lid", senderPn: "5215512345678" },
      }),
    );
    expect(normalized?.fromPhone).toBe("+5215512345678");
  });

  it("descarta números fuera del rango E.164", () => {
    expect(
      normalizeBaileysInbound(message({ key: { id: "A1", remoteJid: "123@s.whatsapp.net" } })),
    ).toBeNull();
    expect(
      normalizeBaileysInbound(
        message({ key: { id: "A1", remoteJid: "1234567890123456@s.whatsapp.net" } }),
      ),
    ).toBeNull();
  });

  it("lee texto extendido cuando no hay conversation", () => {
    const normalized = normalizeBaileysInbound(
      message({ message: { extendedTextMessage: { text: "¿Tienen lugar mañana?" } } }),
    );
    expect(normalized?.text).toBe("¿Tienen lugar mañana?");
  });

  it("descarta ecos de nuestros propios envíos", () => {
    expect(
      normalizeBaileysInbound(message({ key: { id: "A1", remoteJid: "x@s.whatsapp.net", fromMe: true } })),
    ).toBeNull();
  });

  it("descarta grupos, estados y canales", () => {
    for (const remoteJid of [
      "123-456@g.us",
      "status@broadcast",
      "123@newsletter",
    ]) {
      expect(normalizeBaileysInbound(message({ key: { id: "A1", remoteJid } }))).toBeNull();
    }
  });

  it("descarta mensajes sin texto (media, stickers, reacciones)", () => {
    expect(normalizeBaileysInbound(message({ message: { imageMessage: {} } }))).toBeNull();
    expect(normalizeBaileysInbound(message({ message: { conversation: "   " } }))).toBeNull();
  });

  it("descarta eventos sin identificador o sin JID", () => {
    expect(normalizeBaileysInbound(message({ key: { remoteJid: "5215512345678@s.whatsapp.net" } }))).toBeNull();
    expect(normalizeBaileysInbound(message({ key: { id: "A1" } }))).toBeNull();
    expect(normalizeBaileysInbound(null)).toBeNull();
  });
});
