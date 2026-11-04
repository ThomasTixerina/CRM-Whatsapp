import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

// Estado de conexión del canal de pruebas (ADR-0001). El socket vive en el
// worker; el panel solo necesita saber si está conectado, esperando QR o caído.
// Se guarda junto a la sesión —en el volumen que el ADR reserva para Baileys—
// para no meter estado efímero de transporte en la base de datos.

export type BaileysState =
  | "disconnected"
  | "connecting"
  | "qr"
  | "connected"
  | "logged_out"
  | "error";

export type BaileysStatus = {
  state: BaileysState;
  detail?: string;
  /** QR vigente para emparejar. Caduca en segundos y se rota solo. */
  qr?: string;
  qrAt?: string;
  updatedAt: string;
};

export function baileysSessionDir(): string {
  // La ruta viene del entorno: sin el ignore, Turbopack rastrea el proyecto
  // entero como si fuera una dependencia dinámica.
  return resolve(/* turbopackIgnore: true */ process.env.BAILEYS_SESSION_DIR ?? ".baileys");
}

function statusPath(): string {
  return join(baileysSessionDir(), "status.json");
}

export async function readBaileysStatus(): Promise<BaileysStatus | null> {
  try {
    const raw = await readFile(statusPath(), "utf8");
    const parsed = JSON.parse(raw) as BaileysStatus;
    return parsed?.state ? parsed : null;
  } catch {
    return null;
  }
}

// El estado es observabilidad: si el disco falla, el worker sigue atendiendo.
// Se escribe en un temporal y se renombra para que el panel nunca lea un JSON
// a medias y muestre un estado falso.
export async function writeBaileysStatus(next: Omit<BaileysStatus, "updatedAt">): Promise<void> {
  const payload: BaileysStatus = { ...next, updatedAt: new Date().toISOString() };
  const target = statusPath();
  const temp = `${target}.${process.pid}.tmp`;
  try {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(temp, JSON.stringify(payload, null, 2), "utf8");
    await rename(temp, target);
  } catch {
    // sin estado visible; el log del worker sigue siendo la fuente de verdad
    await rm(temp, { force: true }).catch(() => undefined);
  }
}

export async function clearBaileysStatus(): Promise<void> {
  await writeBaileysStatus({ state: "disconnected", detail: "Sin sesión activa." });
}
