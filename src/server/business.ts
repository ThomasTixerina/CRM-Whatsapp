import "server-only";
import { prisma } from "@/lib/db";

// Un negocio por instalación (condición fija). Esta función lo devuelve o
// señala cómo arreglar la instalación.
export async function requireBusiness() {
  const business = await prisma.business.findFirst({ orderBy: { createdAt: "asc" } });
  if (!business) {
    throw new Error("No hay ningún negocio todavía. Créalo en Ajustes → Negocio.");
  }
  return business;
}

export async function requireBehavior() {
  const biz = await requireBusiness();
  const behavior =
    (await prisma.assistantBehavior.findUnique({ where: { businessId: biz.id } })) ??
    (await prisma.assistantBehavior.create({
      data: {
        businessId: biz.id,
        assistantName: "Asistente",
        tone: "CERCANO",
        welcome: "",
        instructions: "",
        neverDo: "",
        offHoursMode: "ATENDER",
      },
    }));
  return { business: biz, behavior };
}

export async function businessIdSafe(): Promise<string> {
  return (await requireBusiness()).id;
}

export async function listHours(businessId: string) {
  return prisma.businessHour.findMany({
    where: { businessId },
    orderBy: [{ day: "asc" }, { openMinutes: "asc" }],
  });
}
