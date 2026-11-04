"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { fEnum, fStr } from "@/lib/form";
import { clearAvatar, storeAsset } from "@/server/assets";
import { requireCapability } from "@/server/auth";
import { requireBehavior, requireBusiness } from "@/server/business";
import { compatibleModels, importCompatibleModels } from "@/server/openrouter";
import type { FormState } from "./behavior";

// ---------------------------------------------------------------------------
// Inicio general (Resumen)
// ---------------------------------------------------------------------------

export async function toggleAssistantAction(_prev: FormState): Promise<FormState> {
  await requireCapability("config:write");
  try {
    const business = await requireBusiness();
    const on = !business.assistantOn;
    await prisma.business.update({ where: { id: business.id }, data: { assistantOn: on } });
    revalidatePath("/resumen");
    return { ok: true, message: on ? "Asistente encendido." : "Asistente en pausa." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo cambiar el interruptor" };
  }
}

// ---------------------------------------------------------------------------
// Ajustes: negocio, IA, marca, usuarios
// ---------------------------------------------------------------------------

const MX_ZONES = [
  "America/Mexico_City",
  "America/Cancun",
  "America/Merida",
  "America/Monterrey",
  "America/Hermosillo",
  "America/Tijuana",
  "America/Chihuahua",
  "America/Ojinaga",
  "America/Bahia_Banderas",
] as const;

export async function saveGeneralAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCapability("config:write");
  try {
    const business = await requireBusiness();
    const name = fStr(formData, "name");
    if (!name) return { error: "El nombre del negocio es obligatorio." };
    const timezone = fEnum(formData, "timezone", MX_ZONES, "America/Mexico_City");
    await prisma.business.update({
      where: { id: business.id },
      data: {
        name,
        address: String(formData.get("address") ?? ""),
        phone: String(formData.get("phone") ?? ""),
        website: String(formData.get("website") ?? ""),
        privacyUrl: String(formData.get("privacyUrl") ?? ""),
        timezone,
      },
    });
    revalidatePath("/ajustes");
    revalidatePath("/resumen");
    return { ok: true, message: `Ajustes generales guardados por ${user.email}.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudieron guardar" };
  }
}

export async function saveModelAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireCapability("config:write");
  try {
    const business = await requireBusiness();
    const model = fStr(formData, "aiModel");
    const known = await compatibleModels();
    if (known.length > 0 && !known.some((m) => m.id === model)) {
      return { error: "Ese modelo no es válido o no admite herramientas." };
    }
    await prisma.business.update({ where: { id: business.id }, data: { aiModel: model } });
    revalidatePath("/ajustes");
    return { ok: true, message: `Modelo de IA guardado: ${model}` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar el modelo" };
  }
}

export async function refreshModelsAction(_prev: FormState): Promise<FormState & { count?: number }> {
  await requireCapability("config:write");
  try {
    const result = await importCompatibleModels();
    if (!result.ok) return { error: result.error ?? "No se pudo actualizar la lista" };
    revalidatePath("/ajustes");
    return { ok: true, message: `Catálogo actualizado: ${result.models?.length ?? 0} modelos con herramientas.`, count: result.models?.length };
  } catch {
    return { error: "No se pudo actualizar la lista (¿hay internet?)" };
  }
}

export async function saveAgencyAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireCapability("config:write");
  try {
    const name = fStr(formData, "agencyName") || "Atiende";
    await prisma.agencySettings.upsert({
      where: { id: "main" },
      create: {},
      update: {},
    });
    await prisma.agencySettings.update({ where: { id: "main" }, data: { agencyName: name } });
    const file = formData.get("logoFile");
    if (file instanceof File && file.size > 0) {
      const old = await prisma.agencySettings.findUnique({ where: { id: "main" }, include: { logoAsset: { select: { id: true } } } });
      const stored = await storeAsset("AGENCY_LOGO", file);
      if (!stored.ok) return { error: stored.error };
      await prisma.agencySettings.update({ where: { id: "main" }, data: { logoAssetId: stored.assetId } });
      if (old?.logoAsset?.id) {
        // swap seguro: la fila ajena refiere al nuevo logo ya
        await prisma.asset.delete({ where: { id: old.logoAsset.id } }).catch(() => {});
      }
    }
    revalidatePath("/ajustes");
    revalidatePath("/", "layout");
    return { ok: true, message: "Marca de la agencia guardada." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar la marca" };
  }
}

export async function removeLogoAction(_prev: FormState): Promise<FormState> {
  await requireCapability("config:write");
  try {
    const settings = await prisma.agencySettings.findUnique({ where: { id: "main" }, include: { logoAsset: { select: { id: true } } } });
    if (settings?.logoAsset?.id) {
      await clearAssetSafe(settings.logoAsset.id);
      revalidatePath("/ajustes");
      revalidatePath("/", "layout");
      return { ok: true, message: "Logo quitado." };
    }
    return { ok: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo quitar el logo" };
  }
}

async function clearAssetSafe(assetId: string): Promise<void> {
  await prisma.agencySettings.update({ where: { id: "main" }, data: { logoAssetId: null } });
  await prisma.asset.delete({ where: { id: assetId } }).catch(() => {});
}

export async function clearAvatarAdminAction(_prev: FormState): Promise<FormState> {
  await requireCapability("config:write");
  try {
    const { behavior } = await requireBehavior();
    if (behavior.avatarAssetId) {
      await clearAvatar(behavior.id, behavior.avatarAssetId);
      revalidatePath("/comportamiento");
      return { ok: true, message: "Avatar quitado." };
    }
    return { ok: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo quitar" };
  }
}
