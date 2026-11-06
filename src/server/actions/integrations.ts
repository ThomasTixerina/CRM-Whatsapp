"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { fBool, fStr } from "@/lib/form";
import { requireCapability } from "@/server/auth";
import { requireBusiness } from "@/server/business";
import {
  GMAIL_EVENT_TYPES,
  type AppointmentEventType,
} from "@/server/integrations/events";
import {
  hasGmailSendScope,
  loadAccessToken,
} from "@/server/integrations/google/oauth";
import {
  buildRawMessage,
  buildTestEmail,
  sendGmailMessage,
} from "@/server/integrations/google/gmail";
import type { FormState } from "./behavior";

// Acciones de la tarjeta de Gmail (propuesta 0005). Solo ADMIN/OWNER pueden
// guardar, conectar o probar. Los tokens siguen cifrados y nunca se devuelven.

export async function saveGmailSettingsAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireCapability("integrations:write");
  try {
    const business = await requireBusiness();
    const enabled = fBool(formData, "gmailEnabled");
    const fromName = fStr(formData, "gmailFromName").slice(0, 120);
    const events: AppointmentEventType[] = GMAIL_EVENT_TYPES.filter((type) =>
      fBool(formData, `event:${type}`),
    );

    if (enabled) {
      const account = await prisma.oauthAccount.findUnique({
        where: { businessId: business.id },
        select: { scope: true },
      });
      if (!account) {
        return { error: "Conecta una cuenta de Google antes de activar el envío por correo." };
      }
      if (!hasGmailSendScope(account.scope)) {
        return {
          error:
            "La cuenta de Google no autorizó Gmail. Usa «Reconectar» y acepta el permiso de envío.",
        };
      }
      if (events.length === 0) {
        return { error: "Marca al menos un evento para enviar por correo." };
      }
    }

    await prisma.business.update({
      where: { id: business.id },
      data: {
        gmailEnabled: enabled,
        gmailFromName: fromName,
        gmailEvents: events,
      },
    });
    revalidatePath("/integraciones");
    return {
      ok: true,
      message: enabled
        ? "Gmail guardado. El envío de correos quedó activo."
        : "Gmail guardado. El envío de correos quedó apagado.",
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar Gmail." };
  }
}

export async function sendTestEmailAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireCapability("integrations:write");
  try {
    const business = await requireBusiness();
    const to = fStr(formData, "to");
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || /[\r\n]/.test(to)) {
      return { error: "Escribe un correo de destino válido." };
    }

    const account = await prisma.oauthAccount.findUnique({
      where: { businessId: business.id },
      select: { email: true, scope: true },
    });
    if (!account) return { error: "Conecta una cuenta de Google primero." };
    if (!hasGmailSendScope(account.scope)) {
      return {
        error:
          "La cuenta de Google no autorizó Gmail. Usa «Reconectar» y acepta el permiso de envío.",
      };
    }

    const token = await loadAccessToken(business.id);
    if (!token.ok) return { error: token.error };

    const content = buildTestEmail({ businessName: business.name });
    const fromName = business.gmailFromName.trim() || business.name;
    const built = buildRawMessage({
      fromName,
      fromEmail: account.email,
      toName: "",
      toEmail: to,
      subject: content.subject,
      text: content.text,
      html: content.html,
    });
    if (!built.ok) return { error: built.error };

    const sent = await sendGmailMessage(token.accessToken, built.raw);
    if (!sent.ok) return { error: sent.error };

    revalidatePath("/integraciones");
    return { ok: true, message: `Correo de prueba enviado a ${to}.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo enviar el correo de prueba." };
  }
}
