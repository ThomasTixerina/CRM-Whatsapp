import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  Clock,
  Globe,
  MessageCircle,
} from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { fmtDate, fmtTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  closeConversationAction,
  releaseConversationAction,
  reopenConversationAction,
  takeConversationAction,
} from "@/server/actions/inbox";
import type { InboxConversation } from "@/server/inbox";
import type { MessageDeliveryStatus } from "@/generated/prisma/client";
import { ReplyForm } from "./reply-form";
import { ScrollToBottom } from "./scroll-to-bottom";
import { StatusBadge } from "./status-badge";

type Message = InboxConversation["messages"][number];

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

function toolNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object" || !("name" in item)) return "";
      return String((item as { name: unknown }).name);
    })
    .filter(Boolean);
}

function DeliveryMark({
  status,
  error,
}: {
  status: MessageDeliveryStatus | null;
  error: string | null;
}) {
  if (!status) return null;
  if (status === "SENT") return <Check className="h-3 w-3" aria-label="Entregado" />;
  if (status === "PENDING") return <Clock className="h-3 w-3" aria-label="Pendiente de envío" />;
  if (status === "FAILED") {
    return (
      <span title={error ?? "Falló el envío"}>
        <AlertTriangle className="text-destructive h-3 w-3" aria-label="Falló el envío" />
      </span>
    );
  }
  return (
    <span title={error ?? "Envío omitido"}>
      <Ban className="h-3 w-3" aria-label="Envío omitido" />
    </span>
  );
}

function MessageBubble({
  message,
  assistantName,
  contactName,
}: {
  message: Message;
  assistantName: string;
  contactName: string;
}) {
  if (message.role === "SYSTEM") {
    return (
      <p className="text-muted-foreground mx-auto max-w-[85%] rounded-full bg-muted px-3 py-1 text-center text-[11px]">
        {message.content}
      </p>
    );
  }

  const human = message.role === "HUMAN";
  const author = message.author?.name || message.author?.email || "Equipo";
  const label = human
    ? author
    : message.role === "ASSISTANT"
      ? assistantName
      : contactName;
  const tools = toolNames(message.toolCalls);

  return (
    <div className={cn("flex flex-col gap-1", human ? "items-end" : "items-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm",
          human
            ? "bg-primary text-primary-foreground rounded-br-sm"
            : "bg-card rounded-bl-sm border",
        )}
      >
        <p className="break-words whitespace-pre-wrap">{message.content}</p>
        {tools.length > 0 ? (
          <p className={cn("mt-1 text-[10px]", human ? "opacity-70" : "text-muted-foreground")}>
            Herramientas: {tools.join(", ")}
          </p>
        ) : null}
        <div
          className={cn(
            "mt-1 flex items-center justify-end gap-1 text-[10px]",
            human ? "opacity-80" : "text-muted-foreground",
          )}
        >
          <span>{fmtTime(message.createdAt)}</span>
          <DeliveryMark status={message.deliveryStatus} error={message.sendError} />
        </div>
      </div>
      <span className="text-muted-foreground px-1 text-[10px]">{label}</span>
    </div>
  );
}

export function ConversationPanel({
  conversation,
  canReply,
  canTake,
  canOverride,
  currentUserId,
  windowState,
  backHref,
}: {
  conversation: InboxConversation;
  canReply: boolean;
  canTake: boolean;
  canOverride: boolean;
  currentUserId: string;
  windowState: "OPEN" | "CLOSED";
  backHref: string;
}) {
  const contactName =
    conversation.contact?.name ||
    conversation.contact?.phone ||
    (conversation.channel === "WEB" ? "Visitante web" : "Sin nombre");
  const assistantName = conversation.business.behavior?.assistantName || "Asistente";
  const takenByOther = conversation.takenById && conversation.takenById !== currentUserId;
  const takenByMe = conversation.takenById === currentUserId;
  const closed = conversation.status === "CLOSED";

  const contactDetail = [conversation.contact?.phone, conversation.contact?.email]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="bg-card flex min-h-[640px] flex-col overflow-hidden rounded-xl border">
      <div className="space-y-3 border-b p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href={backHref}
              className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "lg:hidden")}
              aria-label="Volver a la lista"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <Avatar className="h-10 w-10 shrink-0">
              <AvatarFallback className="bg-secondary text-secondary-foreground text-sm font-semibold">
                {initials(contactName)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{contactName}</p>
              <p className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
                {conversation.channel === "WHATSAPP" ? (
                  <MessageCircle className="h-3.5 w-3.5" />
                ) : (
                  <Globe className="h-3.5 w-3.5" />
                )}
                {conversation.channel === "WHATSAPP" ? "WhatsApp" : "Chat web"}
                {contactDetail ? <span className="truncate">· {contactDetail}</span> : null}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={conversation.status} />
            {takenByOther ? (
              <Badge variant="outline">
                Atiende {conversation.takenBy?.name || conversation.takenBy?.email}
              </Badge>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canTake && !closed && !conversation.takenById ? (
            <ActionForm
              action={takeConversationAction}
              submitLabel="Tomar control"
              buttonSize="sm"
              variant="default"
              layout="inline"
            >
              <input type="hidden" name="conversationId" value={conversation.id} />
            </ActionForm>
          ) : null}

          {canTake && !closed && takenByMe ? (
            <ActionForm
              action={releaseConversationAction}
              submitLabel="Devolver al asistente"
              buttonSize="sm"
              variant="outline"
              layout="inline"
            >
              <input type="hidden" name="conversationId" value={conversation.id} />
            </ActionForm>
          ) : null}

          {canTake && !closed && takenByOther && canOverride ? (
            <ActionForm
              action={releaseConversationAction}
              submitLabel="Liberar control"
              buttonSize="sm"
              variant="outline"
              layout="inline"
            >
              <input type="hidden" name="conversationId" value={conversation.id} />
            </ActionForm>
          ) : null}

          {canTake && !closed ? (
            <ActionForm
              action={closeConversationAction}
              submitLabel="Cerrar"
              buttonSize="sm"
              variant="ghost"
              layout="inline"
            >
              <input type="hidden" name="conversationId" value={conversation.id} />
            </ActionForm>
          ) : null}

          {canTake && closed ? (
            <ActionForm
              action={reopenConversationAction}
              submitLabel="Reabrir"
              buttonSize="sm"
              variant="default"
              layout="inline"
            >
              <input type="hidden" name="conversationId" value={conversation.id} />
            </ActionForm>
          ) : null}
        </div>

        {conversation.handoffReason ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <span className="font-medium">Motivo del traspaso:</span> {conversation.handoffReason}
            {conversation.handoffAt ? (
              <span className="text-amber-800/80"> · {fmtDate(conversation.handoffAt)}</span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div
        id="conversation-thread"
        className="bg-muted/30 max-h-[52vh] min-h-[300px] flex-1 space-y-3 overflow-y-auto p-4"
      >
        {conversation.messages.length === 0 ? (
          <p className="text-muted-foreground py-10 text-center text-sm">
            Todavía no hay mensajes en esta conversación.
          </p>
        ) : (
          conversation.messages.map((message) => (
            <MessageBubble
              key={message.id}
              message={message}
              assistantName={assistantName}
              contactName={contactName}
            />
          ))
        )}
        <ScrollToBottom count={conversation.messages.length} targetId="conversation-thread" />
      </div>

      <div className="border-t p-4">
        {closed ? (
          <p className="text-muted-foreground text-sm">
            La conversación está cerrada. Reábrela para responder o devolverla al asistente.
          </p>
        ) : !canReply ? (
          <p className="text-muted-foreground text-sm">
            Tu rol es de solo lectura: puedes ver la conversación, pero no responder.
          </p>
        ) : windowState === "CLOSED" ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            La ventana de 24 h de WhatsApp está cerrada. El cliente debe escribir primero o hay
            que usar una plantilla aprobada desde Canales.
          </div>
        ) : (
          <ReplyForm conversationId={conversation.id} />
        )}
      </div>
    </section>
  );
}
