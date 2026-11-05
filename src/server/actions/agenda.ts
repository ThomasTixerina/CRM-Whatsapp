"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { fStr } from "@/lib/form";
import { requireCapability, type SessionUser } from "@/server/auth";
import {
  cancelAppointment,
  rescheduleAppointment,
  zonedLocalToUtc,
} from "@/server/agenda";
import type { FormState } from "./behavior";

// Acciones de la agenda (propuesta 0004, fase 3). El permiso se pregunta por
// capacidad; la lógica de negocio vive en `src/server/agenda.ts`.

function businessIdOf(user: SessionUser): string {
  if (!user.membership) throw new Error("Sin membresía activa.");
  return user.membership.businessId;
}

export async function cancelAppointmentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("appointments:write");
  const result = await cancelAppointment({
    businessId: businessIdOf(user),
    appointmentId: fStr(formData, "appointmentId"),
    actorName: user.name,
    reason: fStr(formData, "reason"),
  });
  if (!result.ok) return { error: result.error };
  revalidatePath("/agenda");
  revalidatePath("/resumen");
  revalidatePath("/contactos");
  return {
    ok: true,
    message:
      result.calendar === "failed"
        ? "Cita cancelada. El evento de Calendar no se pudo cancelar; revisa la integración."
        : "Cita cancelada.",
  };
}

export async function rescheduleAppointmentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireCapability("appointments:write");
  const businessId = businessIdOf(user);
  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: { timezone: true },
  });
  if (!business) return { error: "Negocio no encontrado." };

  const startAt = zonedLocalToUtc(fStr(formData, "startAt"), business.timezone);
  if (!startAt) return { error: "Elige una fecha y hora válidas." };

  const result = await rescheduleAppointment({
    businessId,
    appointmentId: fStr(formData, "appointmentId"),
    startAt,
    actorName: user.name,
  });
  if (!result.ok) return { error: result.error };
  revalidatePath("/agenda");
  revalidatePath("/resumen");
  revalidatePath("/contactos");
  return {
    ok: true,
    message:
      result.calendar === "failed"
        ? "Cita reprogramada. El evento de Calendar no se pudo mover; revisa la integración."
        : "Cita reprogramada.",
  };
}
