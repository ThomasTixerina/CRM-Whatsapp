import Link from "next/link";
import { Globe, MessageCircle, Search, X } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { InboxFilter } from "@/server/inbox";
import type {
  ConversationStatus,
  MessageDeliveryStatus,
  MessageRole,
} from "@/generated/prisma/client";
import { StatusBadge } from "./status-badge";

type ConversationRow = {
  id: string;
  channel: "WEB" | "WHATSAPP";
  status: ConversationStatus;
  lastMessageAt: Date;
  contact: { name: string; phone: string | null } | null;
  takenBy: { id: string; name: string; email: string } | null;
  messages: Array<{
    content: string;
    role: MessageRole;
    createdAt: Date;
    deliveryStatus: MessageDeliveryStatus | null;
  }>;
};

type Counts = { attention: number; open: number; mine: number; closed: number };

function href(params: { filter: InboxFilter; q?: string; c?: string }): string {
  const search = new URLSearchParams();
  search.set("f", params.filter);
  if (params.q) search.set("q", params.q);
  if (params.c) search.set("c", params.c);
  return `/conversaciones?${search.toString()}`;
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

function contactLabel(conversation: ConversationRow): string {
  return (
    conversation.contact?.name ||
    conversation.contact?.phone ||
    (conversation.channel === "WEB" ? "Visitante web" : "Sin nombre")
  );
}

function preview(conversation: ConversationRow): string {
  const last = conversation.messages[0];
  if (!last) return "Sin mensajes todavía";
  const prefix =
    last.role === "HUMAN" ? "Equipo: " : last.role === "ASSISTANT" ? "Asistente: " : "";
  const text = last.content.replace(/\s+/g, " ").trim();
  return `${prefix}${text.length > 90 ? `${text.slice(0, 90)}…` : text}`;
}

export function InboxList({
  conversations,
  counts,
  filter,
  search,
  selectedId,
}: {
  conversations: ConversationRow[];
  counts: Counts;
  filter: InboxFilter;
  search: string;
  selectedId: string | null;
}) {
  const filters: Array<{ id: InboxFilter; label: string; count: number }> = [
    { id: "attention", label: "Atención", count: counts.attention },
    { id: "open", label: "Abiertas", count: counts.open },
    { id: "mine", label: "Mías", count: counts.mine },
    { id: "closed", label: "Cerradas", count: counts.closed },
  ];

  return (
    <section className="bg-card flex max-h-[calc(100vh-12rem)] flex-col rounded-xl border">
      <div className="space-y-3 border-b p-3">
        <form action="/conversaciones" method="get" className="relative">
          <input type="hidden" name="f" value={filter} />
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2" />
          <Input
            name="q"
            defaultValue={search}
            placeholder="Buscar por nombre o teléfono"
            className="pl-8"
            aria-label="Buscar conversaciones"
          />
          {search ? (
            <Link
              href={href({ filter })}
              className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2"
              aria-label="Limpiar búsqueda"
            >
              <X className="h-3.5 w-3.5" />
            </Link>
          ) : null}
        </form>

        <div className="flex flex-wrap gap-1">
          {filters.map((item) => {
            const active = item.id === filter;
            return (
              <Link
                key={item.id}
                href={href({ filter: item.id, q: search || undefined })}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
                <span className={cn("text-[10px]", active ? "opacity-80" : "opacity-70")}>
                  {item.count}
                </span>
              </Link>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {conversations.length === 0 ? (
          <div className="text-muted-foreground px-4 py-10 text-center text-sm">
            {search ? "No hay conversaciones que coincidan." : "No hay conversaciones en este filtro."}
          </div>
        ) : (
          <ul className="divide-y">
            {conversations.map((conversation) => {
              const name = contactLabel(conversation);
              const active = conversation.id === selectedId;
              return (
                <li key={conversation.id}>
                  <Link
                    href={href({ filter, q: search || undefined, c: conversation.id })}
                    className={cn(
                      "hover:bg-muted/50 block px-3 py-3 transition-colors",
                      active && "bg-muted",
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <Avatar className="h-9 w-9 shrink-0">
                        <AvatarFallback className="bg-secondary text-secondary-foreground text-xs font-semibold">
                          {initials(name)}
                        </AvatarFallback>
                      </Avatar>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-sm font-medium">{name}</p>
                          <span className="text-muted-foreground shrink-0 text-[10px]">
                            {fmtDate(conversation.lastMessageAt)}
                          </span>
                        </div>
                        <p className="text-muted-foreground mt-0.5 truncate text-xs">
                          {preview(conversation)}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={conversation.status} />
                          <span className="text-muted-foreground inline-flex items-center gap-1 text-[10px]">
                            {conversation.channel === "WHATSAPP" ? (
                              <MessageCircle className="h-3 w-3" />
                            ) : (
                              <Globe className="h-3 w-3" />
                            )}
                            {conversation.channel === "WHATSAPP" ? "WhatsApp" : "Web"}
                          </span>
                          {conversation.takenBy ? (
                            <span className="text-muted-foreground truncate text-[10px]">
                              Atiende {conversation.takenBy.name || conversation.takenBy.email}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
