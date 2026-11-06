import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CALENDAR_EVENTS_SCOPE,
  GMAIL_SEND_SCOPE,
  buildAuthUrl,
  codeChallenge,
  generateCodeVerifier,
  generateState,
  hasScope,
  loadAccessToken,
  mergeScopes,
} from "./oauth";

const prismaMock = vi.hoisted(() => ({
  oauthAccount: { findUnique: vi.fn() },
}));

vi.mock("@/lib/prisma-client", () => ({ prisma: prismaMock }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("OAuth PKCE", () => {
  it("genera un code_verifier válido", () => {
    const verifier = generateCodeVerifier();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("el code_challenge es determinístico y base64url", () => {
    const challenge = codeChallenge("test-verifier");
    expect(challenge).toBe(codeChallenge("test-verifier"));
    expect(challenge).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("genera un state", () => {
    expect(generateState().length).toBeGreaterThan(0);
  });

  it("construye la URL de autorización con PKCE y offline", () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "client123");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    vi.stubEnv("GOOGLE_REDIRECT_URI", "http://localhost:3000/cb");
    const url = buildAuthUrl({ state: "s", codeVerifier: "v" });
    expect(url).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url).toContain("client_id=client123");
    expect(url).toContain("response_type=code");
    expect(url).toContain("access_type=offline");
    expect(url).toContain("prompt=consent");
    expect(url).toContain("code_challenge_method=S256");

    const parsed = new URL(url);
    const scope = parsed.searchParams.get("scope") ?? "";
    expect(scope).toContain("calendar.events");
    expect(scope).toContain("calendar.freebusy");
    expect(scope).not.toContain("auth/calendar ");
    expect(scope).not.toContain("gmail.send");
    expect(parsed.searchParams.get("include_granted_scopes")).toBe("true");
  });

  it("pide Gmail de forma incremental sin perder Calendar", () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "client123");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
    vi.stubEnv("GOOGLE_REDIRECT_URI", "http://localhost:3000/cb");

    const url = buildAuthUrl({ state: "s", codeVerifier: "v", feature: "gmail" });
    const parsed = new URL(url);
    const scope = parsed.searchParams.get("scope") ?? "";

    expect(scope).toContain(GMAIL_SEND_SCOPE);
    expect(scope).toContain(CALENDAR_EVENTS_SCOPE);
    expect(parsed.searchParams.get("include_granted_scopes")).toBe("true");
  });
});

describe("scopes", () => {
  it("compara scopes exactos y acumula los ya concedidos", () => {
    expect(hasScope(`${CALENDAR_EVENTS_SCOPE} ${GMAIL_SEND_SCOPE}`, GMAIL_SEND_SCOPE)).toBe(true);
    expect(hasScope(CALENDAR_EVENTS_SCOPE, GMAIL_SEND_SCOPE)).toBe(false);
    expect(mergeScopes(CALENDAR_EVENTS_SCOPE, GMAIL_SEND_SCOPE)).toBe(
      `${CALENDAR_EVENTS_SCOPE} ${GMAIL_SEND_SCOPE}`,
    );
    expect(mergeScopes(`${CALENDAR_EVENTS_SCOPE} ${CALENDAR_EVENTS_SCOPE}`, GMAIL_SEND_SCOPE)).toBe(
      `${CALENDAR_EVENTS_SCOPE} ${GMAIL_SEND_SCOPE}`,
    );
  });
});

describe("loadAccessToken", () => {
  it("devuelve error tipado si el token guardado no se puede descifrar", async () => {
    prismaMock.oauthAccount.findUnique.mockResolvedValue({
      businessId: "b1",
      accessToken: "v1:malformado",
      refreshToken: "v1:malformado",
      expiresAt: null,
    });

    const result = await loadAccessToken("b1");

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("descifrar");
  });

  it("devuelve error si no hay cuenta conectada", async () => {
    prismaMock.oauthAccount.findUnique.mockResolvedValue(null);

    await expect(loadAccessToken("b1")).resolves.toEqual({
      ok: false,
      error: "Cuenta de Google no conectada.",
    });
  });
});
