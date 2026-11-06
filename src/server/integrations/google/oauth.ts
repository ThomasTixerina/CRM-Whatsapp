import { createHash, randomBytes } from "node:crypto";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { prisma } from "@/lib/prisma-client";

// OAuth 2.0 de Google con PKCE (ADR: "web hace consent PKCE, worker offline").
// Los tokens se guardan cifrados con AES-256-GCM v1 (ADR-0005) y nunca salen al
// navegador ni a los logs.

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";

// Scopes mínimos: eventos (crear/cancelar/listar) y free/busy. No se pide
// acceso completo al calendario ni a otros servicios de Google.
export const CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";
export const CALENDAR_FREEBUSY_SCOPE = "https://www.googleapis.com/auth/calendar.freebusy";
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  CALENDAR_EVENTS_SCOPE,
  CALENDAR_FREEBUSY_SCOPE,
];

// Gmail se pide de forma incremental: la cuenta conserva lo ya concedido
// (`include_granted_scopes=true`) y suma únicamente el envío de correo.
export const GOOGLE_GMAIL_SCOPES = [...GOOGLE_SCOPES, GMAIL_SEND_SCOPE];

export type GoogleFeature = "calendar" | "gmail";

export function scopesFor(feature: GoogleFeature = "calendar"): string[] {
  return feature === "gmail" ? GOOGLE_GMAIL_SCOPES : GOOGLE_SCOPES;
}

/** `scope` llega como lista separada por espacios; compara el scope exacto. */
export function hasScope(scope: string, needed: string): boolean {
  return scope.split(/\s+/).filter(Boolean).includes(needed);
}

export function hasCalendarScopes(scope: string): boolean {
  return hasScope(scope, CALENDAR_EVENTS_SCOPE) && hasScope(scope, CALENDAR_FREEBUSY_SCOPE);
}

export function hasGmailSendScope(scope: string): boolean {
  return hasScope(scope, GMAIL_SEND_SCOPE);
}

export function mergeScopes(...values: string[]): string {
  return Array.from(
    new Set(values.flatMap((value) => value.split(/\s+/).filter(Boolean))),
  ).join(" ");
}

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

// Nota: se lee `process.env` directo y no `envConfig()` porque el worker corre
// bajo tsx y no puede importar módulos marcados con `server-only`.

export function isGoogleConfigured(): boolean {
  return Boolean(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET") && env("GOOGLE_REDIRECT_URI"));
}

export type TokenSet = {
  accessToken: string;
  refreshToken: string;
  expiresAt: Date | null;
  scope: string;
};

// --- PKCE ---

export function generateCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

export function codeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function generateState(): string {
  return randomBytes(16).toString("base64url");
}

export function buildAuthUrl(input: {
  state: string;
  codeVerifier: string;
  feature?: GoogleFeature;
}): string {
  const params = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    redirect_uri: env("GOOGLE_REDIRECT_URI"),
    response_type: "code",
    scope: scopesFor(input.feature).join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    code_challenge: codeChallenge(input.codeVerifier),
    code_challenge_method: "S256",
    state: input.state,
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

// --- Intercambio y refresco ---

export async function exchangeCode(input: {
  code: string;
  codeVerifier: string;
}): Promise<{ ok: true; tokens: TokenSet } | { ok: false; error: string }> {
  const body = new URLSearchParams({
    code: input.code,
    client_id: env("GOOGLE_CLIENT_ID"),
    client_secret: env("GOOGLE_CLIENT_SECRET"),
    redirect_uri: env("GOOGLE_REDIRECT_URI"),
    grant_type: "authorization_code",
    code_verifier: input.codeVerifier,
  });
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!res) return { ok: false, error: "No se pudo conectar con Google para intercambiar el código." };
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    return { ok: false, error: `Google respondió ${res.status}: ${detail.slice(0, 200)}` };
  }
  const json = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!json.access_token) return { ok: false, error: "Google no devolvió access_token." };
  return {
    ok: true,
    tokens: {
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? "",
      expiresAt: json.expires_in ? new Date(Date.now() + json.expires_in * 1000) : null,
      scope: json.scope ?? "",
    },
  };
}

export async function refreshAccessToken(refreshToken: string): Promise<
  { ok: true; accessToken: string; expiresAt: Date | null } | { ok: false; error: string }
> {
  const body = new URLSearchParams({
    client_id: env("GOOGLE_CLIENT_ID"),
    client_secret: env("GOOGLE_CLIENT_SECRET"),
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!res) return { ok: false, error: "No se pudo conectar con Google para refrescar el token." };
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    return { ok: false, error: `Google respondió ${res.status}: ${detail.slice(0, 200)}` };
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) return { ok: false, error: "Google no devolvió access_token al refrescar." };
  return {
    ok: true,
    accessToken: json.access_token,
    expiresAt: json.expires_in ? new Date(Date.now() + json.expires_in * 1000) : null,
  };
}

// --- Persistencia cifrada ---

export async function storeOAuthAccount(input: {
  businessId: string;
  email: string;
  tokens: TokenSet;
}): Promise<void> {
  const existing = await prisma.oauthAccount.findUnique({
    where: { businessId: input.businessId },
    select: { refreshToken: true, scope: true },
  });
  // Google puede omitir el refresh_token en un consentimiento incremental. Si
  // ocurre, se conserva el anterior en vez de dejar la cuenta sin forma de
  // refrescar. El scope devuelto por Google es la fuente de verdad: incluye lo
  // ya concedido gracias a `include_granted_scopes` y refleja una revocación.
  const encryptedRefreshToken = input.tokens.refreshToken
    ? encryptSecret(input.tokens.refreshToken)
    : (existing?.refreshToken ?? encryptSecret(""));
  const scope = input.tokens.scope.trim() || existing?.scope || "";

  await prisma.oauthAccount.upsert({
    where: { businessId: input.businessId },
    create: {
      businessId: input.businessId,
      provider: "google",
      email: input.email,
      scope,
      accessToken: encryptSecret(input.tokens.accessToken),
      refreshToken: encryptedRefreshToken,
      expiresAt: input.tokens.expiresAt,
    },
    update: {
      email: input.email,
      scope,
      accessToken: encryptSecret(input.tokens.accessToken),
      refreshToken: encryptedRefreshToken,
      expiresAt: input.tokens.expiresAt,
    },
  });
}

// Devuelve un access_token válido, refrescándolo si venció. Lo usa el worker
// para hablar con Calendar/Gmail/Sheets.
export async function loadAccessToken(
  businessId: string,
): Promise<{ ok: true; accessToken: string } | { ok: false; error: string }> {
  const account = await prisma.oauthAccount.findUnique({ where: { businessId } });
  if (!account) return { ok: false, error: "Cuenta de Google no conectada." };

  let accessToken: string;
  try {
    accessToken = decryptSecret(account.accessToken);
  } catch {
    return {
      ok: false,
      error: "No se pudo descifrar el token de Google (¿cambió ENCRYPTION_KEY?). Vuelve a conectar la cuenta.",
    };
  }

  if (account.expiresAt && account.expiresAt.getTime() > Date.now() + 60_000) {
    return { ok: true, accessToken };
  }

  let refreshToken: string;
  try {
    refreshToken = decryptSecret(account.refreshToken);
  } catch {
    return {
      ok: false,
      error: "No se pudo descifrar el token de Google (¿cambió ENCRYPTION_KEY?). Vuelve a conectar la cuenta.",
    };
  }
  const refreshed = await refreshAccessToken(refreshToken);
  if (!refreshed.ok) return refreshed;
  await prisma.oauthAccount.update({
    where: { businessId },
    data: { accessToken: encryptSecret(refreshed.accessToken), expiresAt: refreshed.expiresAt },
  });
  return { ok: true, accessToken: refreshed.accessToken };
}

export async function hasGoogleAccount(businessId: string): Promise<boolean> {
  const account = await prisma.oauthAccount.findUnique({ where: { businessId } });
  return Boolean(account);
}

export async function fetchUserEmail(accessToken: string): Promise<string> {
  const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return "";
  const json = (await res.json()) as { email?: string };
  return json.email ?? "";
}

// Revoca el token en Google (mejor esfuerzo). Si falla, la desconexión local
// sigue: el objetivo es que atiende deje de tener acceso.
async function revokeToken(token: string): Promise<void> {
  if (!token) return;
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Sin red o token ya revocado: se ignora y se borra la cuenta local igual.
  }
}

export async function disconnectGoogleAccount(businessId: string): Promise<void> {
  const account = await prisma.oauthAccount.findUnique({ where: { businessId } });
  if (!account) return;
  try {
    await revokeToken(decryptSecret(account.refreshToken));
  } catch {
    // Token ilegible (p. ej. clave rotada): igual se elimina la cuenta local.
  }
  await prisma.oauthAccount.delete({ where: { businessId } });
}
