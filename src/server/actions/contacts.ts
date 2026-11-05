"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fStr } from "@/lib/form";
import { requireCapability, type SessionUser } from "@/server/auth";
import {
  deleteContact,
  setContactOptOut,
  updateContact,
} from "@/server/contacts";
import type { FormState } from "./behavior";

// Acciones de contactos y derechos ARCO (propuesta 0004, fase 3). Cada una
// exige su capacidad y opera siempre dentro del negocio de la sesión.

function businessIdOf(user: SessionUser): string {
  if (!user.membership) throw new Error("Sin membresía activa.");
  return user.membership.businessId;
}

function refresh(contactId?: string): void {
  revalidatePath("/contactos");
  if (contactId) revalidatePath(`/contactos?c=${contactId}`);
  revalidatePath("/agenda");
}

export async function updateContactAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("contacts:write");
  const result = await updateContact({
    businessId: businessIdOf(user),
    contactId: fStr(formData, "contactId"),
    name: fStr(formData, "name"),
    email: fStr(formData, "email"),
    note: fStr(formData, "note"),
    actorName: user.name,
  });
  if (!result.ok) return { error: result.error };
  refresh(fStr(formData, "contactId"));
  return { ok: true, message: result.message };
}

export async function setContactOptOutAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("contacts:write");
  const result = await setContactOptOut({
    businessId: businessIdOf(user),
    contactId: fStr(formData, "contactId"),
    doNotContact: fStr(formData, "doNotContact") === "true",
    actorName: user.name,
  });
  if (!result.ok) return { error: result.error };
  refresh(fStr(formData, "contactId"));
  return { ok: true, message: result.message };
}

export async function deleteContactAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("contacts:delete");
  const result = await deleteContact({
    businessId: businessIdOf(user),
    contactId: fStr(formData, "contactId"),
    actorName: user.name,
  });
  if (!result.ok) return { error: result.error ?? "No se pudo eliminar el contacto." };
  refresh();
  redirect("/contactos?eliminado=1");
}
