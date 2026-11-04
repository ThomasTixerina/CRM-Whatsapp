import type { SendOutcome } from "./provider";

// Puente entre la entrega saliente y el socket de Baileys. `outbound.ts` lo
// comparten el panel y el worker; si importara el conector directamente, la
// librería de Baileys terminaría en el bundle del navegador y en `next build`.
// El worker registra el emisor al conectar y lo retira al caer.

export type BaileysSender = (to: string, text: string) => Promise<SendOutcome>;

type Holder = { sender: BaileysSender | null };

// `globalThis` evita dos registros si el módulo se evalúa en bundles distintos
// dentro del mismo proceso (tsx y Next pueden duplicar módulos).
type GlobalWithSender = typeof globalThis & { __atiendeBaileysSender?: Holder };

function holder(): Holder {
  const global = globalThis as GlobalWithSender;
  global.__atiendeBaileysSender ??= { sender: null };
  return global.__atiendeBaileysSender;
}

export function registerBaileysSender(sender: BaileysSender): void {
  holder().sender = sender;
}

export function unregisterBaileysSender(): void {
  holder().sender = null;
}

export function baileysSenderReady(): boolean {
  return holder().sender !== null;
}

// Retryable: si el socket está reconectando, el job vuelve a la cola en vez de
// darse por perdido.
export async function sendBaileysText(to: string, text: string): Promise<SendOutcome> {
  const sender = holder().sender;
  if (!sender) {
    return {
      ok: false,
      error: "El canal Baileys no está conectado en este proceso.",
      retryable: true,
    };
  }
  return sender(to, text);
}
