import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { appUrl } from "@/lib/app-url";
import { getSessionUser } from "@/server/auth";
import { hasCapability } from "@/lib/permissions";
import { disconnectGoogleAccount } from "@/server/integrations/google/oauth";

// Desconecta la cuenta de Google del negocio: revoca el token (mejor esfuerzo)
// y elimina la fila local. Solo administradores.
export async function POST(): Promise<Response> {
  const user = await getSessionUser();
  if (!user) return NextResponse.redirect(appUrl("/login"), 303);
  if (!hasCapability(user.role, "integrations:write")) return NextResponse.redirect(appUrl("/resumen"), 303);

  const business = await prisma.business.findFirst({ orderBy: { createdAt: "asc" } });
  if (business) await disconnectGoogleAccount(business.id);

  return NextResponse.redirect(appUrl("/integraciones?ok=google-disconnected"), 303);
}
