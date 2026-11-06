import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { appUrl } from "@/lib/app-url";
import { encryptSecret, isEncryptionKeySet } from "@/lib/crypto";
import { getSessionUser } from "@/server/auth";
import { hasCapability } from "@/lib/permissions";
import {
  buildAuthUrl,
  generateCodeVerifier,
  generateState,
  isGoogleConfigured,
  type GoogleFeature,
} from "@/server/integrations/google/oauth";

const STATE_COOKIE = "atiende_google_oauth";

// Inicia el flujo OAuth de Google (PKCE). El estado, el code_verifier y el
// negocio viajan en una cookie cifrada y de corta vida para validar el callback.
// `?feature=gmail` pide el scope incremental de envío de correo.
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const feature: GoogleFeature =
    url.searchParams.get("feature") === "gmail" ? "gmail" : "calendar";

  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(appUrl("/login"));
  if (!hasCapability(user.role, "integrations:write")) {
    return NextResponse.redirect(appUrl("/resumen"));
  }

  const businessId = user.membership?.businessId;
  if (!businessId) return new Response("sin negocio", { status: 503 });
  if (!isGoogleConfigured()) {
    return new Response("Google OAuth no configurado", { status: 503 });
  }
  if (!isEncryptionKeySet()) {
    return new Response(
      "ENCRYPTION_KEY no configurada: no se puede proteger el state de OAuth",
      { status: 503 },
    );
  }

  const state = generateState();
  const codeVerifier = generateCodeVerifier();

  const jar = await cookies();
  jar.set(
    STATE_COOKIE,
    encryptSecret(JSON.stringify({ state, verifier: codeVerifier, businessId, feature })),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 600,
    },
  );

  return NextResponse.redirect(buildAuthUrl({ state, codeVerifier, feature }));
}
