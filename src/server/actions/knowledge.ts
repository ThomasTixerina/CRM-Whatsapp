"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { fStr } from "@/lib/form";
import { requireAdmin } from "@/server/auth";
import { requireBusiness } from "@/server/business";
import { ImportProposal, proposeFromWeb, ssrfSafeUrl } from "@/server/openrouter";
import type { FormState } from "./behavior";

// ---------------------------------------------------------------------------
// Datos del negocio y texto libre
// ---------------------------------------------------------------------------

export async function saveBusinessInfoAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const business = await requireBusiness();
    const name = fStr(formData, "name");
    if (!name) return { error: "El nombre del negocio es obligatorio." };
    await prisma.business.update({
      where: { id: business.id },
      data: {
        name,
        focus: String(formData.get("focus") ?? ""),
        address: String(formData.get("address") ?? ""),
        phone: String(formData.get("phone") ?? ""),
        website: String(formData.get("website") ?? ""),
        privacyUrl: formData.has("privacyUrl") ? fStr(formData, "privacyUrl") : business.privacyUrl,
        timezone: formData.has("timezone") ? fStr(formData, "timezone", business.timezone) : business.timezone,
        extraKnowledge: formData.has("extraKnowledge") ? String(formData.get("extraKnowledge") ?? "") : business.extraKnowledge,
      },
    });
    await prisma.agencySettings.upsert({ where: { id: "main" }, create: {}, update: {} });
    revalidatePath("/conocimiento");
    revalidatePath("/ajustes");
    revalidatePath("/resumen");
    return { ok: true, message: "Datos del negocio guardados." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar" };
  }
}

export async function createBusinessAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const existing = await prisma.business.findFirst();
    if (existing) return { error: "Ya existe un negocio en esta instalación." };
    const name = fStr(formData, "name");
    if (!name) return { error: "Escribe el nombre del negocio." };
    await prisma.business.create({ data: { name, focus: String(formData.get("focus") ?? "") } });
    await prisma.agencySettings.upsert({ where: { id: "main" }, create: {}, update: {} });
    revalidatePath("/ajustes");
    revalidatePath("/resumen");
    return { ok: true, message: `Negocio «${name}» creado. Configúralo en Comportamiento y Conocimiento.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo crear" };
  }
}

// ---------------------------------------------------------------------------
// Servicios
// ---------------------------------------------------------------------------

async function serviceInput(formData: FormData) {
  return {
    name: fStr(formData, "name"),
    description: String(formData.get("description") ?? ""),
    durationMinutes: Number(fStr(formData, "durationMinutes", "30")),
    priceKind: (fStr(formData, "priceKind", "CONSULTAR") || "CONSULTAR") as "FIJO" | "DESDE" | "CONSULTAR",
    priceCents: formData.has("priceCents") && fStr(formData, "priceCents") !== ""
      ? Math.round(Number(fStr(formData, "priceCents").replace(/[^0-9.]/g, "")) * 100)
      : null,
    requiresEvaluation: fStr(formData, "requiresEvaluation") === "on",
    active: fStr(formData, "active") === "on",
  };
}

export async function serviceCreateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const business = await requireBusiness();
    const data = await serviceInput(formData);
    if (!data.name) return { error: "El nombre del servicio es obligatorio." };
    if (!(data.durationMinutes > 0)) return { error: "La duración debe ser mayor a cero." };
    await prisma.service.create({ data: { ...data, businessId: business.id } });
    revalidatePath("/conocimiento");
    return { ok: true, message: `Servicio «${data.name}» agregado.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo crear el servicio" };
  }
}

export async function serviceUpdateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const id = fStr(formData, "serviceId");
    const data = await serviceInput(formData);
    if (!id) return { error: "Falta el servicio a editar." };
    await prisma.service.update({ where: { id }, data });
    revalidatePath("/conocimiento");
    return { ok: true, message: `Servicio «${data.name}» actualizado.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo actualizar el servicio" };
  }
}

export async function serviceDeleteAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const id = fStr(formData, "serviceId");
    if (!id) return { error: "Falta el servicio a eliminar." };
    await prisma.service.delete({ where: { id } });
    revalidatePath("/conocimiento");
    return { ok: true, message: "Servicio eliminado." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo eliminar el servicio" };
  }
}

// ---------------------------------------------------------------------------
// Preguntas frecuentes
// ---------------------------------------------------------------------------

export async function faqCreateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const business = await requireBusiness();
    const question = fStr(formData, "question");
    const answer = String(formData.get("answer") ?? "");
    if (!question || !answer) return { error: "La pregunta y la respuesta son obligatorias." };
    const last = await prisma.faq.findFirst({ where: { businessId: business.id }, orderBy: { order: "desc" } });
    await prisma.faq.create({ data: { businessId: business.id, question, answer, order: (last?.order ?? 10) + 1 } });
    revalidatePath("/conocimiento");
    return { ok: true, message: "Pregunta agregada." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo crear la pregunta" };
  }
}

export async function faqUpdateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const id = fStr(formData, "faqId");
    if (!id) return { error: "Falta la pregunta a editar." };
    const question = fStr(formData, "question");
    const answer = String(formData.get("answer") ?? "");
    if (!question || !answer) return { error: "La pregunta y la respuesta son obligatorias." };
    await prisma.faq.update({ where: { id }, data: { question, answer } });
    revalidatePath("/conocimiento");
    return { ok: true, message: "Pregunta actualizada." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo actualizar la pregunta" };
  }
}

export async function faqDeleteAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const id = fStr(formData, "faqId");
    if (!id) return { error: "Falta la pregunta a eliminar." };
    await prisma.faq.delete({ where: { id } });
    revalidatePath("/conocimiento");
    return { ok: true, message: "Pregunta eliminada." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo eliminar la pregunta" };
  }
}

// ---------------------------------------------------------------------------
// Importar desde una web
// ---------------------------------------------------------------------------

export async function importFromWebAction(_prev: FormState, formData: FormData): Promise<FormState & { proposal?: string }> {
  await requireAdmin();
  try {
    const rawUrl = fStr(formData, "url");
    if (!rawUrl) return { error: "Pega la URL del sitio." };
    const safe = await ssrfSafeUrl(rawUrl);
    if (!safe) return { error: "Esa URL no es de un sitio público (o su dirección es interna). Ese bloqueo es de seguridad." };
    const result = await proposeFromWeb(safe, []);
    if (!result.ok) return { error: result.error };
    return { ok: true, proposal: JSON.stringify(result.proposal) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo importar el sitio" };
  }
}

export async function saveImportedAction(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const business = await requireBusiness();
    const raw = fStr(formData, "proposal");
    const includeServices = fStr(formData, "includeServices") === "on";
    const includeFaqs = fStr(formData, "includeFaqs") === "on";
    const includeBusiness = fStr(formData, "includeBusiness") === "on";
    const includeHours = fStr(formData, "includeHours") === "on";
    if (!raw) return { error: "No hay propuesta que guardar." };

    const proposal = ImportProposal.parse(JSON.parse(raw));
    const created = { services: 0, faqs: 0 };

    if (includeServices && proposal.services.length > 0) {
      const existingServiceNames = (await prisma.service.findMany({ where: { businessId: business.id }, select: { name: true } })).map((s) => s.name.toLowerCase());
      const fresh = proposal.services
        .filter((s) => !existingServiceNames.includes(s.name.toLowerCase()))
        .slice(0, 15);
      await prisma.service.createMany({
        data: fresh.map((s) => ({
          businessId: business.id,
          name: s.name,
          description: s.description,
          durationMinutes: s.durationMinutes,
          priceKind: "DESDE",
          priceCents: s.priceFrom ? parsePriceCents(s.priceFrom) : null,
          requiresEvaluation: s.requiresEvaluation,
        })),
      });
      created.services = fresh.length;
    }

    if (includeFaqs && proposal.faqs.length > 0) {
      const last = await prisma.faq.findFirst({ where: { businessId: business.id }, orderBy: { order: "desc" } });
      let next = (last?.order ?? 10) + 1;
      const existingFaqs = new Set(
        (await prisma.faq.findMany({ where: { businessId: business.id }, select: { question: true } })).map((f) => f.question.toLowerCase()),
      );
      const fresh = proposal.faqs.filter((f) => !existingFaqs.has(f.question.toLowerCase()));
      await prisma.faq.createMany({
        data: fresh.map((f) => ({ businessId: business.id, question: f.question, answer: f.answer, order: next++ })),
      });
      created.faqs = fresh.length;
    }

    if (includeHours && proposal.hours.length > 0) {
      const parsed = proposal.hours
        .map((h) => ({ day: h.day, openMinutes: hhmmToMinutes(h.opens), closeMinutes: hhmmToMinutes(h.closes) }))
        .filter((h) => h.closeMinutes != null && h.openMinutes != null && h.closeMinutes > h.openMinutes)
        .map((h) => ({ day: h.day, openMinutes: h.openMinutes!, closeMinutes: h.closeMinutes! }));
      await prisma.$transaction([
        prisma.businessHour.deleteMany({ where: { businessId: business.id } }),
        prisma.businessHour.createMany({
          data: parsed.map((h) => ({ ...h, businessId: business.id })),
        }),
      ]);
    }

    if (includeBusiness) {
      await prisma.business.update({
        where: { id: business.id },
        data: {
          name: proposal.business.name || business.name,
          focus: proposal.business.focus || business.focus,
          address: proposal.business.address || business.address,
          phone: proposal.business.phone || business.phone,
          website: proposal.business.website || business.website,
        },
      });
    }

    revalidatePath("/conocimiento");
    revalidatePath("/comportamiento");
    return {
      ok: true,
      message: `Guardado: ${created.services} servicios y ${created.faqs} preguntas de la web.`,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "No se pudo guardar la importación" };
  }
}

function hhmmToMinutes(text: string): number | null {
  return parsehhmm(text);
}

function parsehhmm(raw: string): number | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes >= 0 && minutes <= 24 * 60 ? minutes : null;
}

function parsePriceCents(text: string): number | null {
  const num = Number(text.replace(/[^0-9.]/g, "").slice(0, 10));
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) : null;
}
