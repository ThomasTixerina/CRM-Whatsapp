import { prisma } from "@/lib/prisma-client";

// Antelación del recordatorio antes de la cita (se puede afinar más adelante).
export const REMINDER_LEAD_HOURS = 24;

// Programa un recordatorio para una cita confirmada. Idempotente: no duplica un
// recordatorio PENDING para la misma cita.
export async function scheduleReminder(input: {
  businessId: string;
  conversationId: string;
  appointmentId: string;
  startAt: Date;
}): Promise<void> {
  const existing = await prisma.schedulerTask.findFirst({
    where: { kind: "SEND_REMINDER", appointmentId: input.appointmentId, status: "PENDING" },
  });
  if (existing) return;

  await prisma.schedulerTask.create({
    data: {
      kind: "SEND_REMINDER",
      businessId: input.businessId,
      conversationId: input.conversationId,
      appointmentId: input.appointmentId,
      runAt: new Date(input.startAt.getTime() - REMINDER_LEAD_HOURS * 3600 * 1000),
    },
  });
}
