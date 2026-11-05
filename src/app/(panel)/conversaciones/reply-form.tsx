"use client";

import { useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { sendReplyAction } from "@/server/actions/inbox";

export function ReplyForm({ conversationId }: { conversationId: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const submittingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  // En escritorio el foco va directo al composer al abrir la conversación; en
  // móvil se evita abrir el teclado automáticamente.
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
      textareaRef.current?.focus();
    }
  }, []);

  // Llamada directa al server action: evita el submit nativo del formulario y
  // que Enter navegue o recargue la página.
  const submit = async () => {
    const form = formRef.current;
    if (!form || pending || submittingRef.current) return;
    const data = new FormData(form);
    if (!String(data.get("text") ?? "").trim()) return;

    submittingRef.current = true;
    setPending(true);
    setError(null);
    setSent(false);
    try {
      const result = await sendReplyAction({}, data);
      if (!result.ok) {
        setError(result.error ?? "No se pudo enviar el mensaje.");
        textareaRef.current?.focus();
        return;
      }
      const textarea = textareaRef.current;
      if (textarea) {
        textarea.value = "";
        textarea.focus();
        textarea.scrollIntoView({ block: "nearest" });
      }
      setSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo enviar el mensaje.");
      textareaRef.current?.focus();
    } finally {
      submittingRef.current = false;
      setPending(false);
    }
  };

  return (
    <form
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <input type="hidden" name="conversationId" value={conversationId} />
      <div className="flex items-end gap-2">
        <Textarea
          ref={textareaRef}
          name="text"
          required
          maxLength={4000}
          rows={2}
          enterKeyHint="send"
          placeholder="Escribe como persona del equipo…"
          className="min-h-[44px] flex-1 resize-none"
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              pending
            ) {
              return;
            }
            event.preventDefault();
            void submit();
          }}
        />
        <Button type="submit" disabled={pending} className="gap-1.5">
          <Send className="h-4 w-4" />
          {pending ? "Enviando…" : "Enviar"}
        </Button>
      </div>
      {error ? <p className="text-destructive mt-2 text-sm">{error}</p> : null}
      {sent ? <p className="text-muted-foreground mt-2 text-xs">Mensaje enviado.</p> : null}
      <p className="text-muted-foreground mt-2 text-[11px]">Enter envía · Shift+Enter hace salto de línea.</p>
    </form>
  );
}
