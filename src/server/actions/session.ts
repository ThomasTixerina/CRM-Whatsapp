"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { changeOwnPassword, clearSessionCookie } from "@/server/auth";
import { requireSession } from "@/server/auth";

export async function logoutAction(): Promise<void> {
  await clearSessionCookie();
  redirect("/login");
}

export async function changeOwnPasswordAction(
  _prev: { error?: string },
  formData: FormData,
): Promise<{ error?: string }> {
  const user = await requireSession();
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  const next2 = String(formData.get("next2") ?? "");
  if (next !== next2) return { error: "Las dos contraseñas nuevas no coinciden." };
  const result = await changeOwnPassword(user, current, next);
  if (!result.ok) return { error: result.error ?? "No se pudo cambiar la contraseña." };
  revalidatePath("/resumen");
  redirect("/resumen");
}
