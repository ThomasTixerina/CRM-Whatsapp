import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { appUrl } from "@/lib/app-url";
import { envConfig } from "@/lib/config";
import { prisma } from "@/lib/db";
import { unsignPayload } from "@/lib/signed-cookie";
import { createSessionCookie } from "@/server/auth";
import { exchangeAuthCode, googleAuthClientId, verifyGoogleIdToken, type GoogleIdentity } from "@/server/auth/google";
import {
  acceptInvitationForUser,
  defaultBusiness,
  findInvitationByToken,
  findPendingInvitationForEmail,
  invitationIsUsable,
} from "@/server/identity";
import { recordActivity } from "@/server/safety/activity";

const COOKIE = "atiende_auth_oauth";
const MAX_AGE_MS = 15 * 60 * 1000;

type OAuthCookie = {
  state: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  invite?: string;
  createdAt: number;
};

function fail(reason: string): Response {
  return NextResponse.redirect(appUrl(`/login?error=${encodeURIComponent(reason)}`));
}

/**
 * Resuelve la identidad de Google contra la base de datos:
 * - googleSub conocido → esa cuenta.
 * - email conocido sin googleSub → vincula (Google ya verificó el correo).
 * - email nuevo → crea la cuenta sin membresía; la invitación o el admin
 *   deciden si entra.
 */
async function resolveUser(identity: GoogleIdentity) {
  const bySub = await prisma.user.findUnique({ where: { googleSub: identity.sub } });
  if (bySub) return bySub;

  const byEmail = await prisma.user.findUnique({ where: { email: identity.email } });
  if (byEmail) {
    if (byEmail.googleSub && byEmail.googleSub !== identity.sub) return null;
    if (!byEmail.isActive) return null;
    return prisma.user.update({
      where: { id: byEmail.id },
      data: {
        googleSub: identity.sub,
        emailVerifiedAt: new Date(),
        name: byEmail.name || identity.name || identity.email.split("@")[0]!,
      },
    });
  }

  try {
    return await prisma.user.create({
      data: {
        email: identity.email,
        name: identity.name || identity.email.split("@")[0]!,
        googleSub: identity.sub,
        emailVerifiedAt: new Date(),
        passwordHash: null,
        mustChangePassword: false,
      },
    });
  } catch (error) {
    // Carrera entre dos callbacks del mismo correo: se relee por googleSub.
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002") {
      return prisma.user.findUnique({ where: { googleSub: identity.sub } });
    }
    throw error;
  }
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  jar.delete(COOKIE);

  if (oauthError || !code || !state || !raw) return fail("google");

  const payload = unsignPayload<OAuthCookie>(raw);
  if (!payload || payload.state !== state) return fail("google");
  if (Date.now() - payload.createdAt > MAX_AGE_MS) return fail("google-expirado");

  const exchanged = await exchangeAuthCode({
    code,
    codeVerifier: payload.verifier,
    redirectUri: payload.redirectUri,
  });
  if (!exchanged.ok) return fail("google");

  const identity = await verifyGoogleIdToken(exchanged.idToken, {
    clientId: googleAuthClientId(),
    nonce: payload.nonce,
  });
  if (!identity) return fail("google");

  const user = await resolveUser(identity);
  if (!user || !user.isActive) return fail("google-cuenta");

  // ¿Ya tiene membresía? Entra directo.
  const existingMembership = await prisma.membership.findFirst({
    where: { userId: user.id },
    select: { id: true },
  });

  if (!existingMembership) {
    // 1) Invitación: primero el token que trajo el enlace, luego cualquier
    //    invitación pendiente para el correo verificado.
    let invitation =
      payload.invite != null
        ? await findInvitationByToken(payload.invite)
        : null;
    if (
      !invitation ||
      !invitationIsUsable(invitation) ||
      invitation.email.toLowerCase() !== identity.email
    ) {
      invitation = await findPendingInvitationForEmail(identity.email);
    }

    if (invitation && invitationIsUsable(invitation)) {
      const accepted = await acceptInvitationForUser({ invitationId: invitation.id, userId: user.id });
      if (accepted.ok) {
        await createSessionCookie(user.id);
        return NextResponse.redirect(appUrl("/resumen"));
      }
    }

    // 2) Modo abierto: alta automática como lector (desactivado por defecto).
    if (envConfig().REGISTRATION_MODE === "open") {
      const business = await defaultBusiness();
      if (business) {
        await prisma.membership.create({
          data: { userId: user.id, businessId: business.id, role: "VIEWER" },
        });
        await recordActivity({
          businessId: business.id,
          kind: "MEMBERSHIP_CREATED",
          summary: `${user.email} se registró en modo abierto como VIEWER.`,
        }).catch(() => {});
        await createSessionCookie(user.id);
        return NextResponse.redirect(appUrl("/resumen"));
      }
    }
  }

  await createSessionCookie(user.id);

  if (existingMembership) return NextResponse.redirect(appUrl("/resumen"));
  if (envConfig().REGISTRATION_MODE === "invite") {
    return NextResponse.redirect(appUrl("/solicitar-acceso?modo=invite"));
  }
  return NextResponse.redirect(appUrl("/solicitar-acceso"));
}
