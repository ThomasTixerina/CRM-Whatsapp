"use server";

import { revalidatePath } from "next/cache";
import { appUrl } from "@/lib/app-url";
import { fEnum, fStr } from "@/lib/form";
import {
  createUserByAdmin,
  requireCapability,
  resetUserPasswordByAdmin,
  type SessionUser,
} from "@/server/auth";
import {
  approveAccessRequest,
  changeMembershipRole,
  createInvitation,
  rejectAccessRequest,
  removeMembership,
  revokeInvitation,
  setUserActive,
} from "@/server/identity";
import type { FormState } from "./behavior";

const ROLES = ["ADMIN", "AGENT", "VIEWER"] as const;

export type UserActionState = FormState & { link?: string; temp?: string };

function businessIdOf(actor: SessionUser): string {
  if (!actor.membership) throw new Error("Sin membresía activa.");
  return actor.membership.businessId;
}

function refresh(): void {
  revalidatePath("/ajustes/usuarios");
  revalidatePath("/ajustes");
}

export async function inviteUserAction(_prev: UserActionState, formData: FormData): Promise<UserActionState> {
  const actor = await requireCapability("users:manage");
  const email = fStr(formData, "email");
  const result = await createInvitation({
    businessId: businessIdOf(actor),
    email,
    role: fEnum(formData, "role", ROLES, "AGENT"),
    invitedById: actor.id,
  });
  if (!result.ok) return { error: result.error };

  refresh();
  return {
    ok: true,
    link: appUrl(`/invitacion/${result.token}`).toString(),
    message: `Invitación creada para ${email}.`,
  };
}

export async function revokeInvitationAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  const actor = await requireCapability("users:manage");
  const result = await revokeInvitation({
    invitationId: fStr(formData, "invitationId"),
    businessId: businessIdOf(actor),
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "Invitación revocada." };
}

export async function approveAccessRequestAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  const actor = await requireCapability("users:manage");
  const result = await approveAccessRequest({
    requestId: fStr(formData, "requestId"),
    role: fEnum(formData, "role", ROLES, "AGENT"),
    businessId: businessIdOf(actor),
    actorId: actor.id,
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "Solicitud aprobada: la persona ya tiene acceso." };
}

export async function rejectAccessRequestAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  const actor = await requireCapability("users:manage");
  const result = await rejectAccessRequest({
    requestId: fStr(formData, "requestId"),
    businessId: businessIdOf(actor),
    actorId: actor.id,
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "Solicitud rechazada." };
}

export async function changeMemberRoleAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  const actor = await requireCapability("users:manage");
  const result = await changeMembershipRole({
    membershipId: fStr(formData, "membershipId"),
    businessId: businessIdOf(actor),
    role: fEnum(formData, "role", ROLES, "AGENT"),
    actorId: actor.id,
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "Rol actualizado. Surte efecto en la siguiente petición." };
}

export async function removeMemberAction(_prev: UserActionState, formData: FormData): Promise<UserActionState> {
  const actor = await requireCapability("users:manage");
  const result = await removeMembership({
    membershipId: fStr(formData, "membershipId"),
    businessId: businessIdOf(actor),
    actorId: actor.id,
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "Acceso revocado." };
}

export async function toggleMemberActiveAction(
  _prev: UserActionState,
  formData: FormData,
): Promise<UserActionState> {
  const actor = await requireCapability("users:manage");
  const active = fStr(formData, "active") === "true";
  const result = await setUserActive({
    userId: fStr(formData, "userId"),
    businessId: businessIdOf(actor),
    active,
    actorId: actor.id,
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: active ? "Usuario reactivado." : "Usuario desactivado y sesiones cerradas." };
}

export async function createUserAction(_prev: UserActionState, formData: FormData): Promise<UserActionState> {
  const actor = await requireCapability("users:manage");
  const result = await createUserByAdmin({
    email: fStr(formData, "email"),
    name: fStr(formData, "name"),
    role: fEnum(formData, "role", ROLES, "AGENT"),
    businessId: businessIdOf(actor),
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, temp: result.temp, message: "Usuario creado. Guarda la contraseña temporal." };
}

export async function resetPasswordAction(_prev: UserActionState, formData: FormData): Promise<UserActionState> {
  await requireCapability("users:manage");
  const result = await resetUserPasswordByAdmin(fStr(formData, "userId"));
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, temp: result.temp, message: "Contraseña reseteada. Guarda la temporal." };
}
