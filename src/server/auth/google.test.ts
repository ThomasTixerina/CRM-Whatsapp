import { createHash } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import {
  buildAuthUrl,
  generatePkce,
  verifyGoogleIdToken,
  type GoogleIdentity,
} from "./google";

// Verificación del id_token sin red: se firma con una clave RSA local y se
// valida contra un JWKS en memoria. Así se prueban issuer, audiencia, nonce,
// expiración y correo verificado sin depender de Google.

const CLIENT_ID = "test-client-id.apps.googleusercontent.com";
const NONCE = "nonce-de-prueba";

let privateKey: CryptoKey;
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  const publicJwk: JWK = {
    ...(await exportJWK(pair.publicKey)),
    kid: "test-key",
    alg: "RS256",
    use: "sig",
  };
  jwks = createLocalJWKSet({ keys: [publicJwk] });
});

type TokenOptions = {
  payload?: Record<string, unknown>;
  issuer?: string;
  audience?: string;
  expiresAt?: number;
  /** `null` omite el claim `sub`; undefined usa el valor por defecto. */
  subject?: string | null;
};

async function signToken(options: TokenOptions = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  let token = new SignJWT({
    email: "Ana@Example.com",
    email_verified: true,
    name: "Ana Pérez",
    nonce: NONCE,
    ...options.payload,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(options.issuer ?? "https://accounts.google.com")
    .setAudience(options.audience ?? CLIENT_ID)
    .setIssuedAt(now)
    .setExpirationTime(options.expiresAt ?? now + 300);
  if (options.subject !== null) token = token.setSubject(options.subject ?? "google-sub-123");
  return token.sign(privateKey);
}

async function verify(token: string): Promise<GoogleIdentity | null> {
  return verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: NONCE, jwks });
}

describe("verifyGoogleIdToken", () => {
  it("acepta un id_token válido y normaliza el correo", async () => {
    const identity = await verify(await signToken());
    expect(identity).not.toBeNull();
    expect(identity).toMatchObject({
      sub: "google-sub-123",
      email: "ana@example.com",
      emailVerified: true,
      name: "Ana Pérez",
    });
  });

  it("rechaza un nonce distinto", async () => {
    const token = await signToken({ payload: { nonce: "otro-nonce" } });
    expect(await verify(token)).toBeNull();
  });

  it("rechaza un correo no verificado", async () => {
    const token = await signToken({ payload: { email_verified: false } });
    expect(await verify(token)).toBeNull();
  });

  it("rechaza un token sin correo verificado (campo ausente)", async () => {
    const token = await signToken({ payload: { email_verified: undefined } });
    expect(await verify(token)).toBeNull();
  });

  it("rechaza una audiencia distinta", async () => {
    const token = await signToken({ audience: "otro-cliente" });
    expect(await verify(token)).toBeNull();
  });

  it("rechaza un emisor distinto", async () => {
    const token = await signToken({ issuer: "https://evil.example.com" });
    expect(await verify(token)).toBeNull();
  });

  it("acepta el emisor sin esquema que también documenta Google", async () => {
    const token = await signToken({ issuer: "accounts.google.com" });
    expect(await verify(token)).not.toBeNull();
  });

  it("rechaza un token expirado (fuera de la tolerancia)", async () => {
    const past = Math.floor(Date.now() / 1000) - 120;
    const token = await signToken({ expiresAt: past });
    expect(await verify(token)).toBeNull();
  });

  it("rechaza un token firmado con otra clave", async () => {
    const other = await generateKeyPair("RS256");
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      email: "ana@example.com",
      email_verified: true,
      nonce: NONCE,
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer("https://accounts.google.com")
      .setAudience(CLIENT_ID)
      .setSubject("google-sub-123")
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(other.privateKey);
    expect(await verify(token)).toBeNull();
  });

  it("rechaza un token sin correo", async () => {
    const token = await signToken({ payload: { email: undefined } });
    expect(await verify(token)).toBeNull();
  });

  it("rechaza un token sin sub", async () => {
    const token = await signToken({ subject: null });
    expect(await verify(token)).toBeNull();
  });
});

describe("PKCE y URL de autorización", () => {
  it("el code_challenge es SHA-256 del verifier en base64url", () => {
    const pkce = generatePkce();
    const expected = createHash("sha256").update(pkce.codeVerifier).digest("base64url");
    expect(pkce.codeChallenge).toBe(expected);
  });

  it("state, nonce y verifier son distintos e impredecibles", () => {
    const a = generatePkce();
    const b = generatePkce();
    expect(a.state).not.toBe(b.state);
    expect(a.nonce).not.toBe(b.nonce);
    expect(a.codeVerifier).not.toBe(b.codeVerifier);
  });

  it("construye la URL con scope de identidad, nonce y PKCE", () => {
    const url = new URL(
      buildAuthUrl({
        state: "state-1",
        nonce: "nonce-1",
        codeChallenge: "challenge-1",
        redirectUri: "http://localhost:3000/api/auth/google/callback",
        clientId: CLIENT_ID,
      }),
    );
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("client_id")).toBe(CLIENT_ID);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("nonce")).toBe("nonce-1");
    expect(url.searchParams.get("code_challenge")).toBe("challenge-1");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("access_type")).toBe("online");
    expect(url.searchParams.get("prompt")).toBe("select_account");
  });
});
