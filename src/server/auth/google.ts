import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

// OpenID Connect de Google para *identidad*. Es un cliente OAuth distinto del
// de Calendar a propósito (propuesta 0002): iniciar sesión no debe conceder
// acceso al calendario de la clínica.
//
// Este módulo no importa `server-only` para que las pruebas puedan verificar
// el id_token sin levantar Next.

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";

export const GOOGLE_AUTH_SCOPES = ["openid", "email", "profile"] as const;

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

export function googleAuthClientId(): string {
  return env("GOOGLE_AUTH_CLIENT_ID");
}

export function googleAuthRedirectUri(appUrl?: string): string {
  const configured = env("GOOGLE_AUTH_REDIRECT_URI");
  if (configured) return configured;
  const base = (appUrl ?? env("APP_URL") ?? "http://localhost:3000").replace(/\/+$/, "");
  return `${base}/api/auth/google/callback`;
}

export function isGoogleAuthConfigured(): boolean {
  return Boolean(googleAuthClientId() && env("GOOGLE_AUTH_CLIENT_SECRET"));
}

// --- PKCE y parámetros del flujo ---

export type Pkce = {
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
};

export function generatePkce(): Pkce {
  const codeVerifier = randomBytes(32).toString("base64url");
  return {
    state: randomBytes(16).toString("base64url"),
    nonce: randomBytes(16).toString("base64url"),
    codeVerifier,
    codeChallenge: createHash("sha256").update(codeVerifier).digest("base64url"),
  };
}

export function buildAuthUrl(input: {
  state: string;
  nonce: string;
  codeChallenge: string;
  redirectUri: string;
  clientId: string;
  loginHint?: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: GOOGLE_AUTH_SCOPES.join(" "),
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
    access_type: "online",
    prompt: "select_account",
  });
  if (input.loginHint) params.set("login_hint", input.loginHint);
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

// --- Intercambio de código ---

export async function exchangeAuthCode(input: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId?: string;
  clientSecret?: string;
}): Promise<{ ok: true; idToken: string } | { ok: false; error: string }> {
  const clientId = input.clientId ?? googleAuthClientId();
  const clientSecret = input.clientSecret ?? env("GOOGLE_AUTH_CLIENT_SECRET");
  if (!clientId || !clientSecret) return { ok: false, error: "Google Identidad no está configurado." };

  const body = new URLSearchParams({
    code: input.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
    code_verifier: input.codeVerifier,
  });

  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);

  if (!res) return { ok: false, error: "No se pudo conectar con Google para validar el acceso." };
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    return { ok: false, error: `Google respondió ${res.status}: ${detail.slice(0, 200)}` };
  }

  const json = (await res.json()) as { id_token?: string };
  if (!json.id_token) return { ok: false, error: "Google no devolvió el token de identidad." };
  return { ok: true, idToken: json.id_token };
}

// --- Verificación del id_token ---

export type GoogleIdentity = {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string | null;
};

type VerifyKey = Parameters<typeof jwtVerify>[1];

let remoteJwks: VerifyKey | null = null;

function defaultJwks(): VerifyKey {
  remoteJwks ??= createRemoteJWKSet(new URL(JWKS_URL));
  return remoteJwks;
}

/**
 * Valida firma, emisor, audiencia, expiración y nonce del id_token. Devuelve
 * null en cualquier caso que no sea un correo verificado de Google.
 *
 * `jwks` existe para las pruebas: permite inyectar un JWKS local sin red.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  options: { clientId: string; nonce: string; jwks?: VerifyKey; now?: number },
): Promise<GoogleIdentity | null> {
  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(idToken, options.jwks ?? defaultJwks(), {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: options.clientId,
      clockTolerance: 60,
      currentDate: options.now ? new Date(options.now) : undefined,
    });
    payload = verified.payload as Record<string, unknown>;
  } catch {
    return null;
  }

  if (payload.nonce !== options.nonce) return null;
  if (payload.email_verified !== true) return null;

  const sub = typeof payload.sub === "string" ? payload.sub : "";
  const email = typeof payload.email === "string" ? payload.email.toLowerCase().trim() : "";
  if (!sub || !email.includes("@")) return null;

  return {
    sub,
    email,
    emailVerified: true,
    name: typeof payload.name === "string" ? payload.name.trim() : "",
    picture: typeof payload.picture === "string" ? payload.picture : null,
  };
}
