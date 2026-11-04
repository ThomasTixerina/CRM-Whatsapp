import { prisma } from "@/lib/prisma-client";
import type { Prisma } from "@/generated/prisma/client";

const DEBOUNCE_MS = 8_000; // debounce de turnos (ADR-0002)
const MAX_DEBOUNCE_MS = 30_000; // tope anti-hambre: el turno se dispara sí o sí

// Encola un turno de IA para una conversación con debounce: si ya hay un turno
// PENDIENTE para esa conversación, se alarga su ventana en vez de crear otro
// (varios mensajes seguidos se funden en un solo turno). Lo llama el canal de
// entrada (WhatsApp o widget) después de persistir el `Message`.
export async function enqueueTurn(input: {
  businessId: string;
  conversationId: string;
  payload?: Prisma.InputJsonValue;
}): Promise<{ id: string }> {
  const existing = await prisma.agentJob.findFirst({
    where: { kind: "TURN", status: "PENDING", conversationId: input.conversationId },
    orderBy: { availableAt: "asc" },
  });

  if (existing) {
    // Cada mensaje nuevo reinicia la cuenta atrás, pero nunca más allá del tope.
    const floor = existing.createdAt.getTime() + MAX_DEBOUNCE_MS;
    const candidate = Math.min(Date.now() + DEBOUNCE_MS, floor);
    const next = new Date(Math.max(existing.availableAt.getTime(), candidate));
    await prisma.agentJob.update({ where: { id: existing.id }, data: { availableAt: next } });
    return { id: existing.id };
  }

  const job = await prisma.agentJob.create({
    data: {
      kind: "TURN",
      businessId: input.businessId,
      conversationId: input.conversationId,
      payload: input.payload ?? {},
      availableAt: new Date(Date.now() + DEBOUNCE_MS),
    },
  });
  return { id: job.id };
}
