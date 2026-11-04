"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { fBool, fEnum, fStr } from "@/lib/form";
import { DAY_NAMES, parseHHMM } from "@/lib/format";
import { storeAsset } from "@/server/assets";
import { requireCapability } from "@/server/auth";
import { requireBehavior } from "@/server/business";

export type FormState = { ok?: boolean; error?: string; message?: string };

const TONES = ["CERCANO", "PROFESIONAL", "DIRECTO"] as const;
const OFF_HOURS = ["ATENDER", "SOLO_RECADO"] as const;

const HoursRows = z.array(
  z.object({
    day: z.number().int().min(0).max(6),
    open: z.string(),
    close: z.string(),
  }),
);

/** El editor de horarios manda JSON: muchas filas, varios turnos por día. */
function parseHoursJson(raw: string): Array<{ day: number; openMinutes: number; closeMinutes: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "[]");
  } catch {
    throw new Error("El formato de los horarios llegó dañado. Recarga la página e intenta de nuevo.");
  }
  const rows = HoursRows.parse(parsed);
  const out: Array<{ day: number; openMinutes: number; closeMinutes: number }> = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.open && !row.close) continue;
    if (!row.open || !row.close) {
      throw new Error(`Falta la hora de apertura o de cierre en un turno del ${DAY_NAMES[row.day].toLowerCase()}.`);
    }
    const open = parseHHMM(row.open);
    const close = parseHHMM(row.close);
    if (open == null || close == null) {
      throw new Error(`Horario inválido para ${DAY_NAMES[row.day].toLowerCase()}: usa formato de 24 horas, por ejemplo 9:30.`);
    }
    if (close <= open) {
      throw new Error(`El cierre de los ${DAY_NAMES[row.day].toLowerCase()} debe ser posterior a la apertura.`);
    }
    const key = `${row.day}-${open}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ day: row.day, openMinutes: open, closeMinutes: close });
  }
  return out;
}

export async function saveBehaviorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireCapability("config:write");
  try {
    const { business, behavior } = await requireBehavior();

    const name = fStr(formData, "assistantName");
    if (!name) return { error: "El nombre del asistente es obligatorio." };

    // Avatar: si suben uno nuevo, se reemplaza (la referencia se actualiza y
    // el archivo viejo se borra después, ya sin dueño).
    let avatarAssetId = behavior.avatarAssetId;
    let oldAvatarId: string | null = null;
    const file = formData.get("avatarFile");
    if (file instanceof File && file.size > 0) {
      const stored = await storeAsset("ASSISTANT_AVATAR", file);
      if (!stored.ok) return { error: stored.error };
      oldAvatarId = behavior.avatarAssetId;
      avatarAssetId = stored.assetId;
    }

    const hours = parseHoursJson(fStr(formData, "hoursJson"));

    await prisma.$transaction(async (tx) => {
      await tx.assistantBehavior.update({
        where: { id: behavior.id },
        data: {
          assistantName: name,
          tone: fEnum(formData, "tone", TONES, behavior.tone),
          welcome: String(formData.get("welcome") ?? ""),
          instructions: String(formData.get("instructions") ?? ""),
          neverDo: String(formData.get("neverDo") ?? ""),
          offHoursMode: fEnum(formData, "offHoursMode", OFF_HOURS, behavior.offHoursMode),
          handoffQueja: fBool(formData, "handoffQueja"),
          handoffUrgencia: fBool(formData, "handoffUrgencia"),
          handoffPideHumano: fBool(formData, "handoffPideHumano"),
          handoffNoSabe: fBool(formData, "handoffNoSabe"),
          handoffRegla: String(formData.get("handoffRegla") ?? ""),
          avatarAssetId,
        },
      });
      await tx.businessHour.deleteMany({ where: { businessId: business.id } });
      if (hours.length > 0) {
        await tx.businessHour.createMany({ data: hours.map((h) => ({ ...h, businessId: business.id })) });
      }
    });

    if (oldAvatarId && oldAvatarId !== avatarAssetId) {
      await prisma.asset.delete({ where: { id: oldAvatarId } }).catch(() => {});
    }

    revalidatePath("/comportamiento");
    revalidatePath("/comportamiento/prompt");
    revalidatePath("/resumen");
    return { ok: true, message: "Comportamiento guardado." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar el comportamiento" };
  }
}

export async function removeAvatarAction(_prev: FormState): Promise<FormState> {
  await requireCapability("config:write");
  try {
    const { behavior } = await requireBehavior();
    if (!behavior.avatarAssetId) return { ok: true };
    await prisma.assistantBehavior.update({ where: { id: behavior.id }, data: { avatarAssetId: null } });
    await prisma.asset.delete({ where: { id: behavior.avatarAssetId } }).catch(() => {});
    revalidatePath("/comportamiento");
    return { ok: true, message: "Avatar quitado." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo quitar el avatar" };
  }
}
