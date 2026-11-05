import { Badge } from "@/components/ui/badge";
import type { ConversationStatus } from "@/generated/prisma/client";

const LABELS: Record<
  ConversationStatus,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  OPEN: { label: "Abierta", variant: "secondary" },
  HANDOFF: { label: "En atención", variant: "default" },
  NEEDS_ATTENTION: { label: "Necesita atención", variant: "destructive" },
  CLOSED: { label: "Cerrada", variant: "outline" },
};

export function StatusBadge({ status }: { status: ConversationStatus }) {
  const item = LABELS[status];
  return <Badge variant={item.variant}>{item.label}</Badge>;
}
