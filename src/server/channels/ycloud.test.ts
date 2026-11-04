import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeYCloudDelivery,
  sendYCloudMessage,
  YCLOUD_MESSAGES_URL,
} from "./ycloud";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sendYCloudMessage — texto", () => {
  it("envía el cuerpo, la API key y el externalId", async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        jsonResponse({ id: "msg_yc_1", status: "accepted" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendYCloudMessage({
      apiKey: "yc_key",
      from: "+5215500000000",
      message: {
        kind: "text",
        to: "+5215511111111",
        body: "Hola",
        externalId: "msg_local_1",
      },
    });

    expect(result).toEqual({
      ok: true,
      providerMessageId: "msg_yc_1",
      providerStatus: "accepted",
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(YCLOUD_MESSAGES_URL);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["X-API-Key"]).toBe("yc_key");
    expect(JSON.parse(String(init?.body))).toEqual({
      from: "+5215500000000",
      to: "+5215511111111",
      type: "text",
      externalId: "msg_local_1",
      text: { body: "Hola" },
    });
  });

  it("marca reintentable un 429 y no reintentable un 400", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ message: "rate" }, 429)));
    const retryable = await sendYCloudMessage({
      apiKey: "k",
      from: "+5215500000000",
      message: { kind: "text", to: "+5215511111111", body: "Hola" },
    });
    expect(retryable).toEqual({ ok: false, error: "rate", retryable: true });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ errorMessage: "número inválido" }, 400)),
    );
    const permanent = await sendYCloudMessage({
      apiKey: "k",
      from: "+5215500000000",
      message: { kind: "text", to: "+5215511111111", body: "Hola" },
    });
    expect(permanent).toEqual({ ok: false, error: "número inválido", retryable: false });
  });

  it("devuelve error tipado si la red falla", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("fetch failed");
      }),
    );

    const result = await sendYCloudMessage({
      apiKey: "k",
      from: "+5215500000000",
      message: { kind: "text", to: "+5215511111111", body: "Hola" },
    });

    expect(result).toEqual({ ok: false, error: "No se pudo conectar con YCloud.", retryable: true });
  });
});

describe("sendYCloudMessage — plantilla", () => {
  it("envía nombre, idioma y parámetros de cuerpo", async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        jsonResponse({ id: "msg_yc_2", status: "accepted" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await sendYCloudMessage({
      apiKey: "yc_key",
      from: "+5215500000000",
      message: {
        kind: "template",
        to: "+5215511111111",
        name: "recordatorio_cita",
        language: "es_MX",
        parameters: ["Paco", "lunes 2 de noviembre a las 10:00", "Limpieza"],
        externalId: "msg_local_2",
      },
    });

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.type).toBe("template");
    expect(body.template).toEqual({
      name: "recordatorio_cita",
      language: { code: "es_MX" },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: "Paco" },
            { type: "text", text: "lunes 2 de noviembre a las 10:00" },
            { type: "text", text: "Limpieza" },
          ],
        },
      ],
    });
  });

  it("omite components cuando la plantilla no lleva parámetros", async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        jsonResponse({ id: "msg_yc_3", status: "accepted" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await sendYCloudMessage({
      apiKey: "k",
      from: "+5215500000000",
      message: {
        kind: "template",
        to: "+5215511111111",
        name: "aviso",
        language: "es",
      },
    });

    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.template.components).toBeUndefined();
  });

  it("falla si YCloud no devuelve id", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ status: "accepted" })));

    const result = await sendYCloudMessage({
      apiKey: "k",
      from: "+5215500000000",
      message: { kind: "text", to: "+5215511111111", body: "Hola" },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.retryable).toBe(false);
  });
});

describe("normalizeYCloudDelivery", () => {
  const event = (status: string, extra: Record<string, unknown> = {}) => ({
    type: "whatsapp.message.updated",
    whatsappMessage: { id: "msg_yc_1", status, ...extra },
  });

  it("mapea sent, delivered y read a SENT", () => {
    for (const status of ["sent", "delivered", "read"]) {
      expect(normalizeYCloudDelivery(event(status))).toEqual({
        providerMessageId: "msg_yc_1",
        status: "SENT",
      });
    }
  });

  it("mapea failed con el motivo reportado", () => {
    expect(
      normalizeYCloudDelivery(event("failed", { errorCode: "131026", errorMessage: "Undeliverable" })),
    ).toEqual({
      providerMessageId: "msg_yc_1",
      status: "FAILED",
      error: "131026 · Undeliverable",
    });
  });

  it("ignora accepted y otros eventos", () => {
    expect(normalizeYCloudDelivery(event("accepted"))).toBeNull();
    expect(normalizeYCloudDelivery({ type: "whatsapp.inbound_message.received" })).toBeNull();
  });
});
