import { Inbox } from "lucide-react";
import { hasCapability } from "@/lib/permissions";
import { requireCapability } from "@/server/auth";
import {
  conversationWindowState,
  getConversation,
  inboxCounts,
  listConversations,
  parseInboxFilter,
} from "@/server/inbox";
import { ConversationPanel } from "./conversation-panel";
import { InboxList } from "./inbox-list";
import { InboxRealtime } from "./inbox-realtime";

export const dynamic = "force-dynamic";

export default async function ConversacionesPage({
  searchParams,
}: {
  searchParams: Promise<{ f?: string; q?: string; c?: string }>;
}) {
  const user = await requireCapability("inbox:view");
  const params = await searchParams;
  const filter = parseInboxFilter(params.f);
  const search = typeof params.q === "string" ? params.q.trim() : "";
  const selectedId = typeof params.c === "string" ? params.c : null;
  const businessId = user.membership!.businessId;

  const [counts, conversations, selected] = await Promise.all([
    inboxCounts(businessId, user.id),
    listConversations({ businessId, filter, userId: user.id, search }),
    selectedId ? getConversation({ businessId, conversationId: selectedId }) : Promise.resolve(null),
  ]);

  const canReply = hasCapability(user.role, "inbox:reply");
  const canTake = hasCapability(user.role, "inbox:take");
  const canOverride = user.role === "OWNER" || user.role === "ADMIN";

  const backParams = new URLSearchParams({ f: filter });
  if (search) backParams.set("q", search);
  const backHref = `/conversaciones?${backParams.toString()}`;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Conversaciones</h1>
          <p className="page-sub">
            Bandeja compartida: el asistente atiende y tú tomas el control cuando hace falta.
          </p>
        </div>
        <InboxRealtime />
      </header>

      <div className="grid gap-4 lg:grid-cols-[360px,minmax(0,1fr)]">
        <div className={selected ? "hidden lg:block" : "block"}>
          <InboxList
            conversations={conversations}
            counts={counts}
            filter={filter}
            search={search}
            selectedId={selected?.id ?? null}
          />
        </div>

        <div className={selected ? "block" : "hidden lg:block"}>
          {selected ? (
            <ConversationPanel
              conversation={selected}
              canReply={canReply}
              canTake={canTake}
              canOverride={canOverride}
              currentUserId={user.id}
              windowState={conversationWindowState(selected)}
              backHref={backHref}
            />
          ) : (
            <section className="bg-card flex min-h-[640px] items-center justify-center rounded-xl border border-dashed p-8">
              <div className="max-w-sm text-center">
                <Inbox className="text-muted-foreground mx-auto h-10 w-10" />
                <p className="mt-3 text-sm font-medium">Selecciona una conversación</p>
                <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                  Elige un chat de la lista para ver el historial, tomar el control o responder como
                  persona del equipo.
                </p>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
