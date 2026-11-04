import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Cookie firmada para el tránsito del flujo OIDC (state, nonce, PKCE). No
// sustituye a la sesión: solo vive 10 minutos y nunca lleva datos de negocio.
// La clave es AUTH_SECRET; si no existe, se reutiliza ENCRYPTION_KEY para no
// obligar a una variable nueva en instalaciones que ya la tienen.

let ephemeral: string | null = null;

function key(): string {
  const configured = (process.env.AUTH_SECRET || process.env.ENCRYPTION_KEY || "").trim();
  if (configured) return configured;
  // Sin secreto configurado el flujo sigue funcionando en desarrollo, pero una
  // cookie emitida antes de reiniciar el proceso deja de validar. En producción
  // AUTH_SECRET (o ENCRYPTION_KEY) debe estar definida.
  ephemeral ??= randomBytes(32).toString("base64url");
  return ephemeral;
}

export function signPayload(value: unknown): string {
  const body = Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
  const mac = createHmac("sha256", key()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function unsignPayload<T>(raw: string | undefined | null): T | null {
  if (!raw) return null;
  const [body, mac] = raw.split(".");
  if (!body || !mac) return null;
  const expected = createHmac("sha256", key()).update(body).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}
