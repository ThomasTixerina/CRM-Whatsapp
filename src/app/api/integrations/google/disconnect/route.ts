import { NextResponse } from "next/server";
import { appUrl } from "@/lib/app-url";
import { getSessionUser } from "@/server/auth";
import { hasCapability } from "@/lib/permissions";
import { disconnectGoogleAccount } from "@/server/integrations/google/oauth";

// Desconecta la cuenta de Google del negocio: revoca el token (mejor esfuerzo)
// y elimina la fila local. Afecta Calendar y Gmail porque comparten cuenta.
export async function POST(): Promise<Response> {
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(appUrl("/login"), 303);
  if (!hasCapability(user.role, "integrations:write")) {
    return NextResponse.redirect(appUrl("/resumen"), 303);
  }

  const businessId = user.membership?.businessId;
  if (businessId) await disconnectGoogleAccount(businessId);

  return NextResponse.redirect(appUrl("/integraciones?ok=google-disconnected"), 303);
}
