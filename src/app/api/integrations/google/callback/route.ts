import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { appUrl } from "@/lib/app-url";
import { decryptSecret } from "@/lib/crypto";
import { exchangeCode, fetchUserEmail, storeOAuthAccount } from "@/server/integrations/google/oauth";

const STATE_COOKIE = "atiende_google_oauth";

// Callback de Google: valida el estado anti-CSRF, intercambia el código por
// tokens y los guarda cifrados. Redirige al panel de integraciones.
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  const jar = await cookies();
  const raw = jar.get(STATE_COOKIE)?.value;

  const fail = () => NextResponse.redirect(appUrl("/integraciones?error=google"));

  if (error || !code || !state || !raw) return fail();

  let parsed: { state: string; verifier: string };
  try {
    parsed = JSON.parse(decryptSecret(raw)) as { state: string; verifier: string };
  } catch {
    return fail();
  }
  if (parsed.state !== state) return fail();

  jar.delete(STATE_COOKIE);

  const business = await prisma.business.findFirst({ orderBy: { createdAt: "asc" } });
  if (!business) return fail();

  const result = await exchangeCode({ code, codeVerifier: parsed.verifier });
  if (!result.ok) return fail();

  const email = await fetchUserEmail(result.tokens.accessToken).catch(() => "");
  await storeOAuthAccount({ businessId: business.id, email, tokens: result.tokens });

  return NextResponse.redirect(appUrl("/integraciones?ok=google"));
}
