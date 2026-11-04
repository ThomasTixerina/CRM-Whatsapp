import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { hashPassword, temporaryPassword, verifyPassword } from "@/lib/password";
import { capabilitiesFor, hasCapability, type Capability } from "@/lib/permissions";
import type { MembershipRole } from "@/generated/prisma/client";

const COOKIE = "atiende_session";
const TTL_DAYS = 30;

export type MembershipInfo = {
  id: string;
  businessId: string;
  businessName: string;
  role: MembershipRole;
};

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  mustChangePassword: boolean;
  sessionId: string;
  isActive: boolean;
  /** Todas las membresías; la primera (negocio más antiguo) es la activa. */
  memberships: MembershipInfo[];
  membership: MembershipInfo | null;
  role: MembershipRole | null;
  capabilities: Capability[];
};

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export async function createSessionCookie(userId: string): Promise<void> {
  const raw = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TTL_DAYS * 24 * 60 * 60 * 1000);
  await prisma.session.create({
    data: { tokenHash: hashToken(raw), userId, expiresAt },
  });
  const jar = await cookies();
  jar.set(COOKIE, raw, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  if (raw) {
    await prisma.session.deleteMany({ where: { tokenHash: hashToken(raw) } });
  }
  jar.delete(COOKIE);
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  if (!raw) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(raw) },
    include: {
      user: {
        include: {
          memberships: {
            include: { business: { select: { id: true, name: true, createdAt: true } } },
          },
        },
      },
    },
  });

  if (!session || session.expiresAt < new Date()) {
    await prisma.session.deleteMany({ where: { tokenHash: hashToken(raw) } }).catch(() => {});
    return null;
  }

  // Desactivar un usuario invalida todas sus sesiones de inmediato.
  if (!session.user.isActive) {
    await prisma.session.deleteMany({ where: { userId: session.userId } }).catch(() => {});
    return null;
  }

  // Expiración deslizante: se extiende como mucho una vez por hora.
  const extend = session.lastSeenAt.getTime() < Date.now() - 60 * 60 * 1000;
  if (extend) {
    await prisma.session
      .update({
        where: { id: session.id },
        data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + TTL_DAYS * 24 * 3600 * 1000) },
      })
      .catch(() => {});
  }

  const memberships: MembershipInfo[] = session.user.memberships
    .slice()
    .sort((a, b) => a.business.createdAt.getTime() - b.business.createdAt.getTime())
    .map((membership) => ({
      id: membership.id,
      businessId: membership.businessId,
      businessName: membership.business.name,
      role: membership.role,
    }));

  const membership = memberships[0] ?? null;

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name || session.user.email,
    mustChangePassword: session.user.mustChangePassword,
    sessionId: session.id,
    isActive: session.user.isActive,
    memberships,
    membership,
    role: membership?.role ?? null,
    capabilities: capabilitiesFor(membership?.role),
  };
}

/** Sesión válida sin exigir membresía (solicitar acceso, invitaciones, clave). */
export async function requireSession(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}

/** Sesión válida con membresía activa. Es el guard normal del panel. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.mustChangePassword) redirect("/cambiar-clave");
  if (!user.membership) redirect("/solicitar-acceso");
  return user;
}

/**
 * Guard por capacidad. Reemplaza a `requireAdmin()`: el rol es un detalle de
 * implementación, la capacidad es el contrato.
 */
export async function requireCapability(capability: Capability): Promise<SessionUser> {
  const user = await requireUser();
  if (!hasCapability(user.role, capability)) redirect("/resumen");
  return user;
}

// ---------------------------------------------------------------------------
// Límite de intentos de inicio de sesión (en memoria del proceso)
// ---------------------------------------------------------------------------
// ADVERTENCIA: este contador vive en memoria del proceso actual. En producción
// con procesos `web` y `worker` separados (o múltiples réplicas), cada proceso
// lleva su propio contador y no se comparten; además se pierden al reiniciar.
// Fase 6: migrar a Redis o a una tabla de Postgres para compartir el límite
// entre procesos y sobrevivir reinicios.
type Attempt = { count: number; first: number };
const attempts = new Map<string, Attempt>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export function loginBlockedFor(ip: string): number {
  const a = attempts.get(ip);
  if (!a) return 0;
  if (Date.now() - a.first > WINDOW_MS) {
    attempts.delete(ip);
    return 0;
  }
  return a.count >= MAX_ATTEMPTS ? Math.ceil((WINDOW_MS - (Date.now() - a.first)) / 1000) : 0;
}

export function registerFailedLogin(ip: string): void {
  const a = attempts.get(ip);
  if (!a || Date.now() - a.first > WINDOW_MS) {
    attempts.set(ip, { count: 1, first: Date.now() });
  } else {
    a.count += 1;
  }
}

export function clearLoginAttempts(ip: string): void {
  attempts.delete(ip);
}

export async function currentIp(): Promise<string> {
  const hs = await headers();
  return hs.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

// ---------------------------------------------------------------------------
// Flujos de sesión
// ---------------------------------------------------------------------------

export async function loginWithPassword(
  email: string,
  password: string,
): Promise<
  | { ok: true; mustChange: boolean; hasAccess: boolean }
  | { ok: false; error: string }
> {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
    include: { memberships: { select: { id: true } } },
  });
  if (!user || !user.isActive) {
    return { ok: false, error: "Correo o contraseña incorrectos." };
  }
  if (!user.passwordHash) {
    return { ok: false, error: "Esa cuenta usa Google para entrar. Usa «Continuar con Google»." };
  }
  if (!verifyPassword(password, user.passwordHash)) {
    return { ok: false, error: "Correo o contraseña incorrectos." };
  }
  await createSessionCookie(user.id);
  return {
    ok: true,
    mustChange: user.mustChangePassword,
    hasAccess: user.memberships.length > 0,
  };
}

export async function changeOwnPassword(
  sessionUser: SessionUser,
  current: string,
  next: string,
): Promise<{ ok: boolean; error?: string }> {
  if (next.length < 8) return { ok: false, error: "La nueva contraseña debe tener al menos 8 caracteres." };
  const user = await prisma.user.findUnique({ where: { id: sessionUser.id } });
  if (!user) return { ok: false, error: "Usuario no encontrado." };
  // Las cuentas 100% Google no tienen contraseña actual: la sesión ya prueba
  // la identidad y el usuario puede crear una como respaldo.
  if (user.passwordHash && !verifyPassword(current, user.passwordHash)) {
    return { ok: false, error: "La contraseña actual no es correcta." };
  }
  const hash = hashPassword(next);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: hash, mustChangePassword: false },
    }),
    // Se conservan las demás sesiones del propio dispositivo: se borran el resto.
    prisma.session.deleteMany({ where: { userId: user.id, id: { not: sessionUser.sessionId } } }),
  ]);
  return { ok: true };
}

export async function createUserByAdmin(input: {
  email: string;
  name: string;
  role: MembershipRole;
  businessId: string;
}): Promise<{ ok: true; temp: string } | { ok: false; error: string }> {
  const email = input.email.toLowerCase().trim();
  if (!email.includes("@")) return { ok: false, error: "Correo inválido." };
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) {
    return {
      ok: false,
      error: "Ya existe una cuenta con ese correo. Invítala a este negocio o resetea su contraseña.",
    };
  }
  const temp = temporaryPassword();
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email,
        name: input.name.trim() || email.split("@")[0]!,
        passwordHash: hashPassword(temp),
        mustChangePassword: true,
      },
    });
    await tx.membership.create({
      data: { userId: user.id, businessId: input.businessId, role: input.role },
    });
  });
  return { ok: true, temp };
}

export async function resetUserPasswordByAdmin(
  userId: string,
): Promise<{ ok: true; temp: string } | { ok: false; error: string }> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, error: "Usuario no encontrado." };
  const temp = temporaryPassword();
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { passwordHash: hashPassword(temp), mustChangePassword: true },
    }),
    prisma.session.deleteMany({ where: { userId } }),
  ]);
  return { ok: true, temp };
}

