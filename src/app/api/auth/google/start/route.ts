import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { appUrl } from "@/lib/app-url";
import { signPayload } from "@/lib/signed-cookie";
import {
  buildAuthUrl,
  generatePkce,
  googleAuthClientId,
  googleAuthRedirectUri,
  isGoogleAuthConfigured,
} from "@/server/auth/google";

const COOKIE = "atiende_auth_oauth";
const MAX_AGE_SECONDS = 600;

// Inicia el flujo de identidad con Google (OIDC + PKCE). El state, el nonce y
// el code_verifier viajan en una cookie firmada de 10 minutos; el callback los
// compara antes de aceptar nada.
export async function GET(request: Request): Promise<Response> {
  if (!isGoogleAuthConfigured()) {
    return NextResponse.redirect(appUrl("/login?error=google-no-config"));
  }

  const url = new URL(request.url);
  const invite = url.searchParams.get("invite")?.trim() || undefined;
  const pkce = generatePkce();
  const redirectUri = googleAuthRedirectUri();

  const jar = await cookies();
  jar.set(
    COOKIE,
    signPayload({
      state: pkce.state,
      nonce: pkce.nonce,
      verifier: pkce.codeVerifier,
      redirectUri,
      invite,
      createdAt: Date.now(),
    }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/api/auth/google",
      maxAge: MAX_AGE_SECONDS,
    },
  );

  return NextResponse.redirect(
    buildAuthUrl({
      state: pkce.state,
      nonce: pkce.nonce,
      codeChallenge: pkce.codeChallenge,
      redirectUri,
      clientId: googleAuthClientId(),
    }),
  );
}
