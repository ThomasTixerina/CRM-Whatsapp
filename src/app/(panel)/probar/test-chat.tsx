"use client";

import { useRef, useState } from "react";
import { AlertTriangle, Plus, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { fmtTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ConversationStatus, MessageRole } from "@/generated/prisma/client";
import { ScrollToBottom } from "../conversaciones/scroll-to-bottom";

type TestMessage = {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  toolCalls: unknown;
};

type MessageResponse = {
  ok: boolean;
  error?: string;
  messages?: TestMessage[];
  status?: ConversationStatus;
};

function toolNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object" || !("name" in item)) return "";
      return String((item as { name: unknown }).name);
    })
    .filter(Boolean);
}

function Bubble({
  side,
  children,
  meta,
  toolCalls,
}: {
  side: "left" | "right";
  children: React.ReactNode;
  meta?: string;
  toolCalls?: string[];
}) {
  const tools = toolCalls ?? [];
  return (
    <div className={cn("flex flex-col gap-1", side === "right" ? "items-end" : "items-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-xl px-3 py-2 text-[13px] leading-snug shadow-sm",
          side === "left" ? "rounded-bl-sm bg-white" : "rounded-br-sm bg-[#DCF8C6]",
        )}
      >
        <div className="break-words whitespace-pre-wrap">{children}</div>
        {tools.length > 0 ? (
          <p className="text-muted-foreground mt-1 text-[10px]">Herramientas: {tools.join(", ")}</p>
        ) : null}
        {meta ? (
          <span className="text-muted-foreground mt-0.5 block text-right text-[10px]">{meta}</span>
        ) : null}
      </div>
    </div>
  );
}

export function TestChat({
  initialMessages,
  initialStatus,
  assistantName,
  welcome,
  assistantOn,
  hasAvatar,
}: {
  initialMessages: TestMessage[];
  initialStatus: ConversationStatus;
  assistantName: string;
  welcome: string;
  assistantOn: boolean;
  hasAvatar: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const submittingRef = useRef(false);
  const [messages, setMessages] = useState<TestMessage[]>(initialMessages);
  const [status, setStatus] = useState<ConversationStatus>(initialStatus);
  const [pending, setPending] = useState(false);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const blocked = !assistantOn || status !== "OPEN";
  const canSend = !blocked && !pending;
  const showPendingText = pending && pendingText;

  // El chat usa una ruta HTTP normal: el cliente añade los mensajes a su
  // estado y no hay refresco RSC ni submit nativo. Enter nunca navega.
  const submit = async () => {
    const form = formRef.current;
    if (!form || !canSend || submittingRef.current) return;
    const data = new FormData(form);
    const text = String(data.get("text") ?? "").trim();
    if (!text) return;

    submittingRef.current = true;
    setPending(true);
    setError(null);
    setPendingText(text);
    try {
      const response = await fetch("/api/probar/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const payload = (await response.json()) as MessageResponse;
      if (!response.ok || !payload.ok) {
        setError(payload.error ?? "El asistente no pudo responder.");
        textareaRef.current?.focus();
        return;
      }

      setMessages((current) => [...current, ...(payload.messages ?? [])]);
      if (payload.status) setStatus(payload.status);
      const textarea = textareaRef.current;
      if (textarea) {
        textarea.value = "";
        textarea.focus();
        textarea.scrollIntoView({ block: "nearest" });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "El asistente no pudo responder.");
      textareaRef.current?.focus();
    } finally {
      submittingRef.current = false;
      setPending(false);
      setPendingText(null);
    }
  };

  const reset = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/probar/reset", { method: "POST" });
      const payload = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!response.ok || !payload.ok) {
        setError(payload.error ?? "No se pudo crear una conversación nueva.");
        return;
      }
      setMessages([]);
      setStatus("OPEN");
      setPendingText(null);
      textareaRef.current?.focus();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo crear una conversación nueva.");
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="bg-card flex min-h-[620px] flex-col overflow-hidden rounded-xl border shadow-sm">
      <div className="flex items-center gap-3 bg-[#075E54] px-4 py-3 text-white">
        {hasAvatar ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src="/api/avatar" alt={assistantName} className="h-9 w-9 rounded-full object-cover" />
        ) : (
          <div className="bg-background/25 flex h-9 w-9 items-center justify-center rounded-full text-sm font-semibold">
            {assistantName.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{assistantName}</p>
          <p className="text-white/70 text-[11px]">
            {assistantOn ? "en línea · simulación real" : "asistente apagado"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void reset()}
          disabled={pending}
          className="inline-flex items-center gap-1 rounded-lg border border-white/30 px-2.5 py-1 text-[11px] font-medium text-white/90 transition-colors hover:bg-white/10 disabled:opacity-50"
        >
          <Plus className="h-3 w-3" />
          Nueva
        </button>
        <Sparkles className="h-4 w-4 opacity-70" />
      </div>

      <div
        id="test-thread"
        className="flex max-h-[58vh] min-h-[420px] flex-1 flex-col gap-2 overflow-y-auto bg-[#ECE5DD]/70 p-4"
      >
        {messages.length === 0 && !showPendingText ? (
          <Bubble side="left" meta="Ahora">
            {welcome || "¡Hola! Soy el asistente. Escríbeme para probar cómo respondería a tus clientes."}
          </Bubble>
        ) : null}

        {messages.map((message) => {
          if (message.role === "SYSTEM") {
            return (
              <p
                key={message.id}
                className="text-muted-foreground mx-auto max-w-[85%] rounded-full bg-white/70 px-3 py-1 text-center text-[11px]"
              >
                {message.content}
              </p>
            );
          }
          return (
            <Bubble
              key={message.id}
              side={message.role === "USER" ? "right" : "left"}
              meta={fmtTime(message.createdAt)}
              toolCalls={toolNames(message.toolCalls)}
            >
              {message.content}
            </Bubble>
          );
        })}

        {showPendingText ? <Bubble side="right" meta="Enviando…">{pendingText}</Bubble> : null}

        {pending ? (
          <Bubble side="left" meta="Pensando…">
            <span className="text-muted-foreground inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
              El asistente está escribiendo…
            </span>
          </Bubble>
        ) : null}

        <ScrollToBottom
          count={messages.length + (showPendingText ? 1 : 0) + (pending ? 1 : 0)}
          targetId="test-thread"
        />
      </div>

      <div className="border-t p-3">
        {!assistantOn ? (
          <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            El asistente está apagado. Enciéndelo en <strong>Resumen</strong> para probarlo.
          </div>
        ) : null}

        {status !== "OPEN" ? (
          <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              El asistente pasó esta prueba a una persona. Pulsa <strong>Nueva</strong> para seguir
              probando.
            </span>
          </div>
        ) : null}

        <form
          ref={formRef}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex items-end gap-2">
            <Textarea
              ref={textareaRef}
              name="text"
              required
              maxLength={2000}
              rows={2}
              autoFocus
              enterKeyHint="send"
              disabled={blocked}
              placeholder="Escribe como si fueras el cliente…"
              className="min-h-[44px] flex-1 resize-none"
              onKeyDown={(event) => {
                if (
                  event.key !== "Enter" ||
                  event.shiftKey ||
                  event.nativeEvent.isComposing ||
                  !canSend
                ) {
                  return;
                }
                event.preventDefault();
                void submit();
              }}
            />
            <Button type="submit" disabled={!canSend} className="gap-1.5">
              <Send className="h-4 w-4" />
              {pending ? "Pensando…" : "Enviar"}
            </Button>
          </div>
          {error ? <p className="text-destructive mt-2 text-sm">{error}</p> : null}
          <p className="text-muted-foreground mt-2 text-[11px]">
            Enter envía · Shift+Enter hace salto de línea · sin WhatsApp ni Calendar
          </p>
        </form>
      </div>
    </section>
  );
}
