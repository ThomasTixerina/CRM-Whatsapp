import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

// Cifrado versionado AES-256-GCM, formato `v1:iv:tag:ciphertext` (ADR-0005).
// La clave es `ENCRYPTION_KEY`, 32 bytes en base64. Se acepta el prefijo `1:`
// de la primera implementación para no invalidar registros ya guardados.
const CURRENT_VERSION = "v1";
const LEGACY_VERSION = "1";

function loadKey(): Buffer | null {
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length === 32 ? key : null;
}

function ensureKey(): Buffer {
  const key = loadKey();
  if (!key) {
    throw new Error(
      "ENCRYPTION_KEY no está configurada o no son 32 bytes en base64. Genera una con: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"",
    );
  }
  return key;
}

export function isEncryptionKeySet(): boolean {
  return loadKey() !== null;
}

export function encryptionKeyFingerprint(): string {
  const key = loadKey();
  if (!key) return "";
  return createHash("sha256").update(key).digest("hex").slice(0, 6);
}

export function encryptSecret(plain: string): string {
  const key = ensureKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  const out = [
    CURRENT_VERSION,
    iv.toString("base64"),
    tag.toString("base64"),
    enc.toString("base64"),
  ].join(":");
  return out;
}

export function decryptSecret(stored: string): string {
  const parts = stored.split(":");
  if (parts.length !== 4 || (parts[0] !== CURRENT_VERSION && parts[0] !== LEGACY_VERSION)) {
    throw new Error("Formato de secreto desconocido");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = ensureKey();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  const dec = Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]);
  return dec.toString("utf8");
}

/** Máscara segura para mostrar en UI: solo la cola no sensible. */
export function maskSecret(value: string): string {
  if (value.length <= 4) return "••••";
  return `••••••${value.slice(-4)}`;
}

// La validación de la clave es perezosa (en `ensureKey`): lanzar aquí en el
// import rompería `next build` (que importa rutas para analizarlas) y a los
// procesos que aún no usan cifrado. El worker valida en su arranque si hay una
// cuenta de Google conectada pero falta la clave.
