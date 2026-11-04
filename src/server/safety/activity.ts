import { prisma } from "@/lib/prisma-client";
import type { ActivityKind } from "@/generated/prisma/client";

// Registra un evento en `Activity`, la traza legible para humanos (ADR-0006).
// `simulated` marca eventos que en modo seguro no tocaron proveedores externos.
export async function recordActivity(input: {
  businessId: string;
  conversationId?: string | null;
  contactId?: string | null;
  kind: ActivityKind;
  summary: string;
  simulated?: boolean;
}): Promise<void> {
  await prisma.activity.create({
    data: {
      businessId: input.businessId,
      conversationId: input.conversationId ?? null,
      contactId: input.contactId ?? null,
      kind: input.kind,
      summary: input.summary,
      simulated: input.simulated ?? false,
    },
  });
}
