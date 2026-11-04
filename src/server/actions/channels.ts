"use server";

import { revalidatePath } from "next/cache";
import { rm } from "node:fs/promises";
import { prisma } from "@/lib/db";
import { fBool, fEnum, fStr } from "@/lib/form";
import { requireCapability } from "@/server/auth";
import { requireBusiness } from "@/server/business";
import {
  clearYCloudApiKey,
  isE164,
  sendTestWhatsApp,
  storeYCloudApiKey,
} from "@/server/channels/outbound";
import { activeProviderId } from "@/server/channels/provider";
import {
  baileysSessionDir,
  readBaileysStatus,
  writeBaileysStatus,
} from "@/server/channels/baileys-status";
import type { FormState } from "./behavior";

const TEMPLATE_LANGUAGES = ["es_MX", "es_ES", "es", "en_US", "en"] as const;
const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;

// Guarda la configuración del canal oficial. La API key se cifra (ADR-0005) y
// nunca se devuelve al navegador; el formulario solo permite reemplazarla o
// quitarla.
export async function saveWhatsAppChannelAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireCapability("channels:write");
  try {
    const business = await requireBusiness();
    const whatsappNumber = fStr(formData, "whatsappNumber");
    if (whatsappNumber && !isE164(whatsappNumber)) {
      return {
        error: "El número debe estar en formato E.164, por ejemplo +5215512345678.",
      };
    }

    const reminderTemplate = fStr(formData, "reminderTemplate");
    if (reminderTemplate && !TEMPLATE_NAME.test(reminderTemplate)) {
      return {
        error: "El nombre de la plantilla solo admite minúsculas, números y guiones bajos.",
      };
    }

    const reminderTemplateLanguage = fEnum(
      formData,
      "reminderTemplateLanguage",
      TEMPLATE_LANGUAGES,
      "es_MX",
    );

    const apiKey = fStr(formData, "apiKey");
    const clearApiKey = fBool(formData, "clearApiKey");
    if (apiKey && clearApiKey) {
      return { error: "Escribe una API key nueva o marca quitarla, no ambas cosas." };
    }
    if (apiKey) await storeYCloudApiKey(business.id, apiKey);
    else if (clearApiKey) await clearYCloudApiKey(business.id);

    await prisma.business.update({
      where: { id: business.id },
      data: { whatsappNumber, reminderTemplate, reminderTemplateLanguage },
    });

    revalidatePath("/canales");
    revalidatePath("/resumen");
    return { ok: true, message: "Canal de WhatsApp guardado." };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "No se pudo guardar el canal de WhatsApp.",
    };
  }
}

// Envía una prueba real. Dentro de la ventana de 24 h usa texto libre; fuera de
// ella exige la plantilla aprobada configurada (nunca envía libre).
export async function sendTestWhatsAppAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireCapability("channels:write");
  try {
    const business = await requireBusiness();
    const to = fStr(formData, "to");
    const text =
      fStr(formData, "text") ||
      "Prueba de Atiende: tu canal de WhatsApp está conectado y listo.";

    if (!isE164(to)) {
      return { error: "El destinatario debe estar en formato E.164, por ejemplo +5215512345678." };
    }

    const result = await sendTestWhatsApp({ businessId: business.id, to, text });
    revalidatePath("/canales");
    return result.ok ? { ok: true, message: result.message } : { error: result.error };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "No se pudo enviar la prueba.",
    };
  }
}

// Borra la sesión local de Baileys desde el panel (ADR-0006: la sesión del
// canal se elimina solo desde aquí). Sin ella, el conector genera un QR nuevo
// en la siguiente conexión. Con el socket conectado no se permite: el worker
// volvería a escribir las credenciales en el siguiente evento.
export async function resetBaileysSessionAction(): Promise<FormState> {
  await requireCapability("channels:write");
  if (activeProviderId() !== "baileys") {
    return { error: "El canal Baileys no está activo en esta instalación." };
  }

  const status = await readBaileysStatus();
  if (status?.state === "connected") {
    return {
      error:
        "Desvincula el número desde WhatsApp (Dispositivos vinculados) antes de borrar la sesión local.",
    };
  }

  try {
    await rm(baileysSessionDir(), {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
    await writeBaileysStatus({
      state: "disconnected",
      detail:
        "Sesión borrada desde el panel. El worker generará un QR nuevo al reconectar; si no aparece, reinícialo.",
    });
    revalidatePath("/canales");
    return { ok: true, message: "Sesión de Baileys borrada." };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "No se pudo borrar la sesión de Baileys.",
    };
  }
}
