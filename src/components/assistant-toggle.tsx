"use client";

import { useActionState, useEffect } from "react";
import { Switch } from "@/components/ui/switch";
import { toggleAssistantAction } from "@/server/actions/settings";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export function AssistantToggle({ on, disabled }: { on: boolean; disabled?: boolean }) {
  const [state, formAction, pending] = useActionState(toggleAssistantAction, {});

  useEffect(() => {
    if (state.error) toast.error(state.error);
    else if (state.ok && state.message) toast.success(state.message);
  }, [state]);

  return (
    <form action={formAction}>
      <button
        type="submit"
        disabled={disabled || pending}
        className={cn(
          "flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors disabled:opacity-60",
          on ? "border-primary/40 bg-primary/10 hover:bg-primary/15" : "bg-muted/50 hover:bg-muted",
        )}
      >
        <Switch checked={on} tabIndex={-1} aria-hidden className="pointer-events-none" />
        <span className="text-sm">
          <span className="block font-semibold">
            {on ? "Asistente encendido" : "Asistente en pausa"}
          </span>
          <span className="text-muted-foreground block text-xs">
            {on ? "Responde en WhatsApp y el chat web" : "Los mensajes se guardan y quedan en la bandeja"}
          </span>
        </span>
      </button>
    </form>
  );
}
