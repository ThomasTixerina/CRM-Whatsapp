import "server-only";
import { prisma } from "@/lib/db";
import { requireUser } from "@/server/auth";

// Un negocio por instalación (condición fija). El negocio activo sale de la
// membresía de la sesión; ya no de un `findFirst` global. Cuando exista
// multi-clínica, solo cambiará de dónde sale la membresía activa.
export async function requireBusiness() {
  const user = await requireUser();
  if (!user.membership) {
    throw new Error("Tu cuenta no tiene acceso a ningún negocio. Pide una invitación al administrador.");
  }
  const business = await prisma.business.findUnique({ where: { id: user.membership.businessId } });
  if (!business) {
    throw new Error("El negocio de tu membresía ya no existe. Habla con el administrador.");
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
