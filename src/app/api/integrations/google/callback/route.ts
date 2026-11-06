import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { appUrl } from "@/lib/app-url";
import { decryptSecret } from "@/lib/crypto";
import { getSessionUser } from "@/server/auth";
import {
  exchangeCode,
  fetchUserEmail,
  storeOAuthAccount,
} from "@/server/integrations/google/oauth";

const STATE_COOKIE = "atiende_google_oauth";

// Callback de Google: valida el estado anti-CSRF, comprueba que el negocio del
// state pertenezca a la sesión, intercambia el código por tokens y los guarda
// cifrados. Redirige al panel de integraciones.
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  const jar = await cookies();
  const raw = jar.get(STATE_COOKIE)?.value;

  const fail = () => NextResponse.redirect(appUrl("/integraciones?error=google"));

  if (error || !code || !state || !raw) return fail();

  let parsed: { state: string; verifier: string; businessId?: string };
  try {
    parsed = JSON.parse(decryptSecret(raw)) as {
      state: string;
      verifier: string;
      businessId?: string;
    };
  } catch {
    return fail();
  }
  if (parsed.state !== state) return fail();

  const user = await getSessionUser();
  if (!user?.membership) return fail();
  const businessId = parsed.businessId ?? user.membership.businessId;
  if (!user.memberships.some((membership) => membership.businessId === businessId)) {
    return fail();
  }

  jar.delete(STATE_COOKIE);

  const result = await exchangeCode({ code, codeVerifier: parsed.verifier });
  if (!result.ok) return fail();

  const email = await fetchUserEmail(result.tokens.accessToken).catch(() => "");
  await storeOAuthAccount({ businessId, email, tokens: result.tokens });

  return NextResponse.redirect(appUrl("/integraciones?ok=google"));
}
