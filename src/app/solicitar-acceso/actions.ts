"use server";

import { revalidatePath } from "next/cache";
import { fStr } from "@/lib/form";
import { requireSession } from "@/server/auth";
import { createAccessRequest } from "@/server/identity";
import type { FormState } from "@/server/actions/behavior";

export async function requestAccessAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireSession();
  if (user.membership) return { error: "Ya tienes acceso a este negocio." };

  const result = await createAccessRequest({
    userId: user.id,
    name: fStr(formData, "name"),
    message: fStr(formData, "message"),
  });
  if (!result.ok) return { error: result.error };

  revalidatePath("/solicitar-acceso");
  return {
    ok: true,
    message: result.already
      ? "Tu solicitud ya estaba en revisión. El administrador la verá pronto."
      : "Solicitud enviada. Un administrador la revisará y te dará acceso.",
  };
}
