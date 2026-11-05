"use server";

import { revalidatePath } from "next/cache";
import { fStr } from "@/lib/form";
import { requireCapability, type SessionUser } from "@/server/auth";
import {
  closeConversation,
  releaseConversation,
  reopenConversation,
  sendHumanReply,
  takeConversation,
} from "@/server/inbox";
import type { FormState } from "./behavior";

function actor(user: SessionUser) {
  if (!user.membership) throw new Error("Sin membresía activa.");
  return {
    businessId: user.membership.businessId,
    userId: user.id,
    actorName: user.name,
  };
}

function refresh(): void {
  revalidatePath("/conversaciones");
}

export async function takeConversationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("inbox:take");
  const result = await takeConversation({
    ...actor(user),
    conversationId: fStr(formData, "conversationId"),
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "Tomaste el control de la conversación." };
}

export async function releaseConversationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("inbox:take");
  const result = await releaseConversation({
    ...actor(user),
    conversationId: fStr(formData, "conversationId"),
    allowOverride: user.role === "OWNER" || user.role === "ADMIN",
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "La conversación volvió al asistente." };
}

export async function closeConversationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("inbox:take");
  const result = await closeConversation({
    businessId: actor(user).businessId,
    conversationId: fStr(formData, "conversationId"),
    actorName: user.name,
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "Conversación cerrada." };
}

export async function reopenConversationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("inbox:take");
  const result = await reopenConversation({
    businessId: actor(user).businessId,
    conversationId: fStr(formData, "conversationId"),
    actorName: user.name,
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "Conversación reabierta." };
}

export async function sendReplyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("inbox:reply");
  const result = await sendHumanReply({
    ...actor(user),
    conversationId: fStr(formData, "conversationId"),
    text: fStr(formData, "text"),
  });
  if (!result.ok) return { error: result.error };
  refresh();
  return { ok: true, message: "Mensaje enviado." };
}
