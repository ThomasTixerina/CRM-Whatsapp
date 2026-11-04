import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { recordActivity } from "@/server/safety/activity";
import type { ActivityKind, MembershipRole } from "@/generated/prisma/client";

// Reglas de identidad de la fase 1: membresías, invitaciones y solicitudes de
// acceso. Ninguna de estas funciones decide permisos; eso vive en los guards
// (`requireCapability`). Aquí solo se aplican las invariantes de negocio.

export const INVITATION_TTL_DAYS = 7;

export function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

export function hashInvitationToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function newInvitationToken(): string {
  return randomBytes(32).toString("base64url");
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

async function audit(businessId: string | null, kind: ActivityKind, summary: string): Promise<void> {
  if (!businessId) return;
  await recordActivity({ businessId, kind, summary }).catch(() => {
    // La auditoría no debe tumbar el flujo de identidad; el evento queda
    // pendiente en los logs del proceso si la escritura falla.
  });
}

export async function defaultBusiness() {
  return prisma.business.findFirst({ orderBy: { createdAt: "asc" } });
}

// ---------------------------------------------------------------------------
// Invitaciones
// ---------------------------------------------------------------------------

export async function createInvitation(input: {
  businessId: string;
  email: string;
  role: MembershipRole;
  invitedById: string;
}): Promise<{ ok: true; token: string; expiresAt: Date } | { ok: false; error: string }> {
  const email = normalizeEmail(input.email);
  if (!email.includes("@")) return { ok: false, error: "Escribe un correo válido." };
  if (input.role === "OWNER") {
    return { ok: false, error: "El rol de propietario solo se asigna desde la base de datos (ADR-0008)." };
  }

  const existing = await prisma.user.findUnique({
    where: { email },
    include: { memberships: { where: { businessId: input.businessId }, select: { id: true } } },
  });
  if (existing?.memberships.length) {
    return { ok: false, error: "Esa persona ya tiene acceso a este negocio." };
  }

  const raw = newInvitationToken();
  const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000);

  await prisma.$transaction(async (tx) => {
    // Una invitación pendiente por correo: la anterior se revoca.
    await tx.invitation.updateMany({
      where: { businessId: input.businessId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.invitation.create({
      data: {
        businessId: input.businessId,
        email,
        role: input.role,
        tokenHash: hashInvitationToken(raw),
        expiresAt,
        invitedById: input.invitedById,
      },
    });
  });

  await audit(input.businessId, "INVITATION_CREATED", `Invitación para ${email} con rol ${input.role}.`);
  return { ok: true, token: raw, expiresAt };
}

export async function findInvitationByToken(raw: string) {
  return prisma.invitation.findUnique({
    where: { tokenHash: hashInvitationToken(raw) },
    include: { business: { select: { id: true, name: true } } },
  });
}

export function invitationIsUsable(invitation: {
  acceptedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date;
}): boolean {
  return !invitation.acceptedAt && !invitation.revokedAt && invitation.expiresAt.getTime() > Date.now();
}

export async function findPendingInvitationForEmail(email: string) {
  return prisma.invitation.findFirst({
    where: {
      email: normalizeEmail(email),
      acceptedAt: null,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
    include: { business: { select: { id: true, name: true } } },
  });
}

/**
 * Consume la invitación y crea la membresía en una sola transacción. El
 * `updateMany` condicional es la carrera: solo una petición puede pasar de
 * pendiente a aceptada, y si la membresía falla la invitación no se quema.
 */
export async function acceptInvitationForUser(input: {
  invitationId: string;
  userId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const invitation = await prisma.invitation.findUnique({
    where: { id: input.invitationId },
    include: { business: { select: { id: true, name: true } } },
  });
  const user = await prisma.user.findUnique({ where: { id: input.userId } });
  if (!invitation || !user) return { ok: false, error: "Invitación no encontrada." };
  if (normalizeEmail(user.email) !== normalizeEmail(invitation.email)) {
    return { ok: false, error: "Esta invitación es para otro correo." };
  }
  if (!invitationIsUsable(invitation)) {
    return { ok: false, error: "La invitación ya fue usada, se revocó o expiró." };
  }

  const won = await prisma.$transaction(async (tx) => {
    const claimed = await tx.invitation.updateMany({
      where: {
        id: invitation.id,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count !== 1) return false;
    await tx.membership.upsert({
      where: { userId_businessId: { userId: user.id, businessId: invitation.businessId } },
      create: { userId: user.id, businessId: invitation.businessId, role: invitation.role },
      update: {},
    });
    return true;
  });
  if (!won) return { ok: false, error: "La invitación ya fue usada, se revocó o expiró." };

  await audit(invitation.businessId, "INVITATION_ACCEPTED", `${user.email} aceptó la invitación.`);
  return { ok: true };
}

export async function acceptInvitationWithPassword(input: {
  rawToken: string;
  name: string;
  password: string;
}): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const invitation = await findInvitationByToken(input.rawToken);
  if (!invitation || !invitationIsUsable(invitation)) {
    return { ok: false, error: "La invitación ya fue usada, se revocó o expiró." };
  }
  if (input.password.length < 8) {
    return { ok: false, error: "La contraseña debe tener al menos 8 caracteres." };
  }

  const existing = await prisma.user.findUnique({ where: { email: invitation.email } });
  if (existing && !existing.isActive) {
    return { ok: false, error: "Esa cuenta está desactivada. Habla con el administrador." };
  }

  const hash = hashPassword(input.password);
  const result = await prisma.$transaction(async (tx) => {
    const claimed = await tx.invitation.updateMany({
      where: {
        id: invitation.id,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count !== 1) return null;

    const user = existing
      ? await tx.user.update({
          where: { id: existing.id },
          data: {
            passwordHash: hash,
            mustChangePassword: false,
            name: existing.name || input.name.trim() || existing.email.split("@")[0]!,
          },
        })
      : await tx.user.create({
          data: {
            email: invitation.email,
            name: input.name.trim() || invitation.email.split("@")[0]!,
            passwordHash: hash,
            mustChangePassword: false,
          },
        });

    await tx.membership.upsert({
      where: { userId_businessId: { userId: user.id, businessId: invitation.businessId } },
      create: { userId: user.id, businessId: invitation.businessId, role: invitation.role },
      update: {},
    });
    return user;
  });

  if (!result) return { ok: false, error: "La invitación ya fue usada, se revocó o expiró." };

  await audit(invitation.businessId, "INVITATION_ACCEPTED", `${result.email} aceptó la invitación.`);
  return { ok: true, userId: result.id };
}

export async function revokeInvitation(input: {
  invitationId: string;
  businessId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const invitation = await prisma.invitation.findUnique({ where: { id: input.invitationId } });
  if (!invitation || invitation.businessId !== input.businessId) {
    return { ok: false, error: "Invitación no encontrada." };
  }
  if (invitation.acceptedAt) return { ok: false, error: "La invitación ya fue aceptada." };
  await prisma.invitation.update({
    where: { id: invitation.id },
    data: { revokedAt: new Date() },
  });
  await audit(input.businessId, "INVITATION_REVOKED", `Invitación de ${invitation.email} revocada.`);
  return { ok: true };
}

export async function listPendingInvitations(businessId: string) {
  return prisma.invitation.findMany({
    where: { businessId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    include: { invitedBy: { select: { name: true, email: true } } },
  });
}

// ---------------------------------------------------------------------------
// Solicitudes de acceso
// ---------------------------------------------------------------------------

export async function createAccessRequest(input: {
  userId: string;
  name: string;
  message: string;
}): Promise<{ ok: true; already: boolean } | { ok: false; error: string }> {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    include: { memberships: { select: { id: true } } },
  });
  if (!user) return { ok: false, error: "Sesión no válida." };
  if (user.memberships.length > 0) return { ok: false, error: "Ya tienes acceso a este negocio." };

  const pending = await prisma.accessRequest.findFirst({
    where: { email: user.email, status: "PENDING" },
    select: { id: true },
  });
  if (pending) return { ok: true, already: true };

  const business = await defaultBusiness();
  try {
    await prisma.accessRequest.create({
      data: {
        email: user.email,
        name: input.name.trim() || user.name,
        googleSub: user.googleSub,
        message: input.message.trim(),
        businessId: business?.id ?? null,
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: true, already: true };
    throw error;
  }

  await audit(business?.id ?? null, "ACCESS_REQUESTED", `${user.email} solicitó acceso.`);
  return { ok: true, already: false };
}

export async function listPendingAccessRequests(businessId: string | null) {
  return prisma.accessRequest.findMany({
    where: {
      status: "PENDING",
      ...(businessId ? { OR: [{ businessId }, { businessId: null }] } : {}),
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function latestAccessRequestForEmail(email: string) {
  return prisma.accessRequest.findFirst({
    where: { email: normalizeEmail(email) },
    orderBy: { createdAt: "desc" },
  });
}

export async function approveAccessRequest(input: {
  requestId: string;
  role: MembershipRole;
  businessId: string;
  actorId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (input.role === "OWNER") {
    return { ok: false, error: "El rol de propietario solo se asigna desde la base de datos (ADR-0008)." };
  }

  const request = await prisma.accessRequest.findUnique({ where: { id: input.requestId } });
  if (!request) return { ok: false, error: "Solicitud no encontrada." };
  if (request.status !== "PENDING") return { ok: false, error: "La solicitud ya fue revisada." };

  const user = await prisma.user.findUnique({ where: { email: request.email } });
  if (user?.googleSub && request.googleSub && user.googleSub !== request.googleSub) {
    return { ok: false, error: "La cuenta de Google no coincide con la solicitud. Recházala y pide una nueva." };
  }

  const claimed = await prisma.accessRequest.updateMany({
    where: { id: request.id, status: "PENDING" },
    data: {
      status: "APPROVED",
      reviewedById: input.actorId,
      reviewedAt: new Date(),
      businessId: input.businessId,
    },
  });
  if (claimed.count !== 1) return { ok: false, error: "La solicitud ya fue revisada." };

  const target =
    user ??
    (await prisma.user.create({
      data: {
        email: request.email,
        name: request.name || request.email.split("@")[0]!,
        googleSub: request.googleSub,
        emailVerifiedAt: request.googleSub ? new Date() : null,
        passwordHash: null,
        mustChangePassword: false,
      },
    }));

  if (!target.isActive) {
    await prisma.user.update({ where: { id: target.id }, data: { isActive: true } });
  }

  await prisma.membership.upsert({
    where: { userId_businessId: { userId: target.id, businessId: input.businessId } },
    create: { userId: target.id, businessId: input.businessId, role: input.role },
    update: {},
  });

  await audit(input.businessId, "ACCESS_APPROVED", `${request.email} aprobado con rol ${input.role}.`);
  await audit(input.businessId, "MEMBERSHIP_CREATED", `${request.email} ahora es ${input.role}.`);
  return { ok: true };
}

export async function rejectAccessRequest(input: {
  requestId: string;
  businessId: string;
  actorId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const request = await prisma.accessRequest.findUnique({ where: { id: input.requestId } });
  if (!request) return { ok: false, error: "Solicitud no encontrada." };
  if (request.status !== "PENDING") return { ok: false, error: "La solicitud ya fue revisada." };

  const claimed = await prisma.accessRequest.updateMany({
    where: { id: request.id, status: "PENDING" },
    data: {
      status: "REJECTED",
      reviewedById: input.actorId,
      reviewedAt: new Date(),
      businessId: request.businessId ?? input.businessId,
    },
  });
  if (claimed.count !== 1) return { ok: false, error: "La solicitud ya fue revisada." };

  await audit(input.businessId, "ACCESS_REJECTED", `${request.email} rechazado.`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Membresías
// ---------------------------------------------------------------------------

export async function listMembers(businessId: string) {
  return prisma.membership.findMany({
    where: { businessId },
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    include: {
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          isActive: true,
          googleSub: true,
          passwordHash: true,
          emailVerifiedAt: true,
          createdAt: true,
        },
      },
    },
  });
}

async function ownerCount(businessId: string): Promise<number> {
  return prisma.membership.count({ where: { businessId, role: "OWNER" } });
}

export async function changeMembershipRole(input: {
  membershipId: string;
  businessId: string;
  role: MembershipRole;
  actorId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const membership = await prisma.membership.findUnique({
    where: { id: input.membershipId },
    include: { user: { select: { email: true } } },
  });
  if (!membership || membership.businessId !== input.businessId) {
    return { ok: false, error: "Miembro no encontrado." };
  }
  if (membership.role === input.role) return { ok: true };
  if (input.role === "OWNER") {
    return { ok: false, error: "El rol de propietario solo se asigna desde la base de datos (ADR-0008)." };
  }
  if (membership.role === "OWNER" && (await ownerCount(input.businessId)) <= 1) {
    return { ok: false, error: "No puedes quitar al último propietario del negocio." };
  }

  await prisma.membership.update({ where: { id: membership.id }, data: { role: input.role } });
  await audit(
    input.businessId,
    "MEMBERSHIP_ROLE_CHANGED",
    `${membership.user.email}: ${membership.role} → ${input.role}.`,
  );
  return { ok: true };
}

export async function removeMembership(input: {
  membershipId: string;
  businessId: string;
  actorId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const membership = await prisma.membership.findUnique({
    where: { id: input.membershipId },
    include: { user: { select: { id: true, email: true } } },
  });
  if (!membership || membership.businessId !== input.businessId) {
    return { ok: false, error: "Miembro no encontrado." };
  }
  if (membership.userId === input.actorId) {
    return { ok: false, error: "No puedes quitarte a ti mismo; pide a otro administrador." };
  }
  if (membership.role === "OWNER" && (await ownerCount(input.businessId)) <= 1) {
    return { ok: false, error: "No puedes quitar al último propietario del negocio." };
  }

  await prisma.membership.delete({ where: { id: membership.id } });
  await audit(input.businessId, "MEMBERSHIP_REVOKED", `${membership.user.email} perdió el acceso.`);
  return { ok: true };
}

export async function setUserActive(input: {
  userId: string;
  businessId: string;
  active: boolean;
  actorId: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (input.userId === input.actorId) {
    return { ok: false, error: "No puedes desactivar tu propia cuenta." };
  }
  const target = await prisma.user.findUnique({
    where: { id: input.userId },
    include: { memberships: { where: { businessId: input.businessId } } },
  });
  if (!target || target.memberships.length === 0) {
    return { ok: false, error: "Usuario no encontrado en este negocio." };
  }
  if (!input.active) {
    for (const membership of target.memberships) {
      if (membership.role === "OWNER" && (await ownerCount(input.businessId)) <= 1) {
        return { ok: false, error: "No puedes desactivar al último propietario del negocio." };
      }
    }
  }

  await prisma.$transaction([
    prisma.user.update({ where: { id: target.id }, data: { isActive: input.active } }),
    ...(input.active ? [] : [prisma.session.deleteMany({ where: { userId: target.id } })]),
  ]);

  await audit(
    input.businessId,
    "MEMBERSHIP_DEACTIVATED",
    `${target.email} ${input.active ? "reactivado" : "desactivado"}.`,
  );
  return { ok: true };
}
