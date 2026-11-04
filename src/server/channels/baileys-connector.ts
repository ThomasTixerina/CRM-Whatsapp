import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
} from "baileys";
import type { WAMessage, WASocket } from "baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";
import { log } from "@/lib/log";
import { ingestInboundMessage } from "./ingest";
import { normalizeBaileysInbound } from "./baileys";
import { registerBaileysSender, unregisterBaileysSender } from "./baileys-bridge";
import { createEncryptedAuthState } from "./baileys-auth";
import { baileysSessionDir, writeBaileysStatus } from "./baileys-status";
import type { SendOutcome } from "./provider";

// Conector de Baileys (canal de pruebas, ADR-0001). Vive dentro del worker
// porque el worker ya es Ãºnico por instalaciÃ³n gracias al advisory lock: un
// solo lÃ­der, un solo socket. AsÃ­ la entrega saliente no necesita IPC y el
// relevo ante caÃ­da es el mismo que el de la cola.
//
// Sin plantillas ni ventana de 24 h: fuera de este canal las reglas de Meta no
// aplican. El riesgo de bloqueo del nÃºmero es real y por eso el flag estÃ¡
// apagado por defecto y el ADR exige un chip desechable.

const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 60_000;
// Sin sesión registrada el socket se cierra cada ~2 min y hay que volver a
// mostrar QR: esperar el backoff completo dejaría el panel congelado.
const QR_RECONNECT_MS = 5_000;
const JID_CACHE_MS = 6 * 60 * 60 * 1000;

let socket: WASocket | null = null;
let running = false;
let connecting = false;
let attempts = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
const jidCache = new Map<string, { jid: string; expiresAt: number }>();

export function isBaileysConnected(): boolean {
  return Boolean(socket?.user);
}

export async function startBaileysConnector(): Promise<void> {
  if (running) return;
  running = true;
  attempts = 0;
  try {
    await connect();
  } catch (error) {
    running = false;
    const detail = error instanceof Error ? error.message : String(error);
    await writeBaileysStatus({ state: "error", detail });
    throw error;
  }
}

export async function stopBaileysConnector(): Promise<void> {
  running = false;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  unregisterBaileysSender();
  jidCache.clear();
  const current = socket;
  socket = null;
  if (current) {
    try {
      current.end(undefined);
    } catch {
      // el socket ya estaba cerrado
    }
  }
  await writeBaileysStatus({ state: "disconnected", detail: "Worker detenido." });
}

async function connect(): Promise<void> {
  if (!running || connecting) return;
  connecting = true;
  try {
    await writeBaileysStatus({ state: "connecting" });

    const { state, saveCreds } = await createEncryptedAuthState(baileysSessionDir());
    const versionInfo = await fetchLatestBaileysVersion().catch((error) => {
      log.warn(
        { error: error instanceof Error ? error.message : String(error) },
        "baileys: no se pudo consultar la versiÃ³n; se usa la incluida en la librerÃ­a",
      );
      return null;
    });

    const sock = makeWASocket({
      ...(versionInfo ? { version: versionInfo.version } : {}),
      auth: state,
      logger: pino({ level: "silent" }),
      printQRInTerminal: false,
      browser: Browsers.ubuntu("Atiende"),
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 60_000,
      defaultQueryTimeoutMs: 30_000,
    });
    socket = sock;

    sock.ev.on("creds.update", () => {
      void saveCreds().catch((error) =>
        log.error(
          { error: error instanceof Error ? error.message : String(error) },
          "baileys: no se pudo guardar la sesiÃ³n",
        ),
      );
    });

    sock.ev.on("messages.upsert", ({ messages, type }) => {
      if (type !== "notify") return; // 'append' es histÃ³rico, no mensaje nuevo
      void handleMessages(messages);
    });

    sock.ev.on("connection.update", (update) => {
      void handleConnectionUpdate(sock, update).catch((error) =>
        log.error(
          { error: error instanceof Error ? error.message : String(error) },
          "baileys: fallo al procesar el estado de conexiÃ³n",
        ),
      );
    });
  } finally {
    connecting = false;
  }
}

type ConnectionUpdate = {
  connection?: string;
  qr?: string;
  lastDisconnect?: { error?: unknown };
};

async function handleConnectionUpdate(sock: WASocket, update: ConnectionUpdate): Promise<void> {
  const { connection, qr, lastDisconnect } = update;

  if (qr) {
    qrcode.generate(qr, { small: true });
    await writeBaileysStatus({
      state: "qr",
      qr,
      qrAt: new Date().toISOString(),
      detail: "Escanea el QR desde WhatsApp â€º Dispositivos vinculados.",
    });
    log.info("baileys: QR listo para emparejar");
  }

  if (connection === "open") {
    attempts = 0;
    registerBaileysSender(sendViaSocket);
    const user = sock.user?.id ? `+${sock.user.id.split(":")[0]?.replace(/\D/g, "") ?? ""}` : undefined;
    await writeBaileysStatus({ state: "connected", detail: user });
    log.info({ user }, "baileys conectado");
    return;
  }

  if (connection !== "close") return;

  unregisterBaileysSender();
  jidCache.clear();
  if (socket === sock) socket = null;

  const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)
    ?.output?.statusCode;

  // 401: la sesiÃ³n se cerrÃ³ desde el telÃ©fono. Reintentar solo generarÃ­a QR
  // nuevos sin resolver nada; hay que emparejar de cero.
  if (statusCode === DisconnectReason.loggedOut) {
    running = false;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    await writeBaileysStatus({
      state: "logged_out",
      detail: "La sesiÃ³n se cerrÃ³ desde el telÃ©fono. Borra .baileys y vuelve a emparejar.",
    });
    log.warn("baileys: sesiÃ³n cerrada desde el telÃ©fono; el conector se detiene");
    return;
  }

  // 515 (restartRequired) es parte del emparejamiento: reconectar de inmediato.
  // Antes de emparejar no hay nada que proteger con backoff; después sí, para
  // no martillar el servidor durante una caída.
  const registered = sock.authState?.creds?.registered ?? false;
  const delay =
    statusCode === DisconnectReason.restartRequired
      ? 1_000
      : registered
        ? backoffDelay()
        : QR_RECONNECT_MS;
  await writeBaileysStatus({
    state: "disconnected",
    detail: `Reconectando en ${Math.round(delay / 1000)} s (cÃ³digo ${statusCode ?? "?"}).`,
  });
  log.warn({ statusCode, delay }, "baileys: conexiÃ³n cerrada; se reintenta");
  scheduleReconnect(delay);
}

function backoffDelay(): number {
  attempts += 1;
  return Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.min(attempts, 5));
}

function scheduleReconnect(delay: number): void {
  if (!running) return;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect().catch((error) => {
      log.error(
        { error: error instanceof Error ? error.message : String(error) },
        "baileys: la reconexiÃ³n fallÃ³",
      );
      if (running) scheduleReconnect(backoffDelay());
    });
  }, delay);
}

async function handleMessages(messages: WAMessage[]): Promise<void> {
  for (const message of messages) {
    const normalized = normalizeBaileysInbound(message);
    if (!normalized) {
      // Un LID sin `senderPn` no permite responder por teléfono. Se registra
      // para poder diagnosticarlo sin crear un contacto con un número falso.
      if (message.key?.remoteJid?.endsWith("@lid")) {
        log.warn(
          { remoteJid: message.key.remoteJid },
          "baileys: mensaje direccionado por LID sin teléfono; se ignora",
        );
      }
      continue;
    }
    try {
      await ingestInboundMessage(normalized);
    } catch (error) {
      log.error(
        {
          error: error instanceof Error ? error.message : String(error),
          messageKey: normalized.messageKey,
        },
        "baileys: la ingesta del mensaje fallÃ³",
      );
    }
  }
}

type JidResolution =
  | { ok: true; jid: string }
  | { ok: false; retryable: boolean; error: string };

// WhatsApp MÃ©xico conserva JIDs con el `1` histÃ³rico en algunos nÃºmeros, asÃ­
// que no se puede componer el JID a mano: se pregunta al servidor y se cachea.
async function resolveJid(sock: WASocket, to: string): Promise<JidResolution> {
  const digits = to.replace(/\D/g, "");
  if (!digits) return { ok: false, retryable: false, error: "El destinatario no tiene dÃ­gitos." };

  const cached = jidCache.get(digits);
  if (cached && cached.expiresAt > Date.now()) return { ok: true, jid: cached.jid };

  try {
    const results = await sock.onWhatsApp(digits);
    const found = results?.find((entry) => entry.exists);
    if (!found?.jid) {
      return { ok: false, retryable: false, error: `El nÃºmero ${to} no tiene WhatsApp.` };
    }
    const jid = jidNormalizedUser(found.jid);
    jidCache.set(digits, { jid, expiresAt: Date.now() + JID_CACHE_MS });
    return { ok: true, jid };
  } catch (error) {
    return {
      ok: false,
      retryable: true,
      error: `No se pudo verificar ${to} en WhatsApp: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

async function sendViaSocket(to: string, text: string): Promise<SendOutcome> {
  const sock = socket;
  if (!sock?.user) {
    return { ok: false, error: "Baileys no estÃ¡ conectado.", retryable: true };
  }

  const resolved = await resolveJid(sock, to);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error, retryable: resolved.retryable };
  }

  try {
    const sent = await sock.sendMessage(resolved.jid, { text });
    return {
      ok: true,
      providerMessageId: sent?.key?.id ?? `baileys-${Date.now()}`,
      providerStatus: "sent",
    };
  } catch (error) {
    const statusCode = (error as { output?: { statusCode?: number } }).output?.statusCode;
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      retryable: statusCode !== DisconnectReason.loggedOut && statusCode !== DisconnectReason.forbidden,
    };
  }
}
