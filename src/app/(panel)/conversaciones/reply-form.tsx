"use client";

import { useActionState, useEffect, useRef } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { sendReplyAction } from "@/server/actions/inbox";

type State = { ok?: boolean; error?: string; message?: string };

export function ReplyForm({ conversationId }: { conversationId: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState<State, FormData>(sendReplyAction, {});

  useEffect(() => {
    if (!state.ok) return;
    const textarea = formRef.current?.querySelector("textarea");
    if (textarea) textarea.value = "";
  }, [state]);

  return (
    <form ref={formRef} action={formAction}>
      <input type="hidden" name="conversationId" value={conversationId} />
      <div className="flex items-end gap-2">
        <Textarea
          name="text"
          required
          maxLength={4000}
          rows={2}
          placeholder="Escribe como persona del equipo…"
          className="min-h-[44px] flex-1 resize-none"
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              formRef.current?.requestSubmit();
            }
          }}
        />
        <Button type="submit" disabled={pending} className="gap-1.5">
          <Send className="h-4 w-4" />
          {pending ? "Enviando…" : "Enviar"}
        </Button>
      </div>
      {state.error ? <p className="text-destructive mt-2 text-sm">{state.error}</p> : null}
      {state.ok && state.message ? (
        <p className="text-muted-foreground mt-2 text-xs">{state.message}</p>
      ) : null}
      <p className="text-muted-foreground mt-2 text-[11px]">Enter envía · Shift+Enter hace salto de línea.</p>
    </form>
  );
}
