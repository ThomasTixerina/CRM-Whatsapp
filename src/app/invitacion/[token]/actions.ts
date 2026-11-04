"use server";

import { redirect } from "next/navigation";
import { fStr } from "@/lib/form";
import { createSessionCookie, requireSession } from "@/server/auth";
import { acceptInvitationForUser, acceptInvitationWithPassword, findInvitationByToken } from "@/server/identity";
import type { FormState } from "@/server/actions/behavior";

export async function acceptInvitationWithSessionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireSession();
  const invitation = await findInvitationByToken(fStr(formData, "token"));
  if (!invitation) return { error: "Invitación no encontrada." };

  const result = await acceptInvitationForUser({ invitationId: invitation.id, userId: user.id });
  if (!result.ok) return { error: result.error };
  redirect("/resumen");
}

/** Variante para un `<form action>` simple (sin estado de React). */
export async function acceptInvitationAction(formData: FormData): Promise<void> {
  const token = fStr(formData, "token");
  const user = await requireSession();
  const invitation = await findInvitationByToken(token);
  if (!invitation) redirect(`/invitacion/${encodeURIComponent(token)}?error=1`);

  const result = await acceptInvitationForUser({ invitationId: invitation.id, userId: user.id });
  if (!result.ok) redirect(`/invitacion/${encodeURIComponent(token)}?error=1`);
  redirect("/resumen");
}

export async function acceptInvitationWithPasswordAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const password = fStr(formData, "password");
  const confirm = fStr(formData, "confirm");
  if (password !== confirm) return { error: "Las dos contraseñas no coinciden." };

  const result = await acceptInvitationWithPassword({
    rawToken: fStr(formData, "token"),
    name: fStr(formData, "name"),
    password,
  });
  if (!result.ok) return { error: result.error };

  await createSessionCookie(result.userId);
  redirect("/resumen");
}
