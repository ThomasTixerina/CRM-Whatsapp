"use client";

import { useActionState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

export type ActionState = {
  ok?: boolean;
  error?: string;
  message?: string;
  temp?: string;
  link?: string;
  proposal?: string;
};

type ServerAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

type Props = {
  action: ServerAction;
  /**
   * Contenido del formulario. Opcional para formularios de solo botón
   * (por ejemplo, los que mandan campos ocultos o nada).
   */
  children?: React.ReactNode;
  submitLabel?: string;
  pendingLabel?: string;
  variant?: React.ComponentProps<typeof Button>["variant"];
  buttonSize?: "sm" | "default";
  /** stack: botón debajo con margen; inline: formulario de una línea, sin margen (para tablas). */
  layout?: "stack" | "inline";
  className?: string;
  toastOk?: boolean;
  /** Texto de confirmación antes de enviar (acciones destructivas). */
  confirm?: string;
};

export function ActionForm({
  action,
  children,
  submitLabel = "Guardar",
  pendingLabel = "Guardando…",
  variant = "default",
  buttonSize = "default",
  layout = "stack",
  className,
  toastOk = true,
  confirm,
}: Props) {
  const [state, formAction, pending] = useActionState(action as ServerAction, {});

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    if (confirm && !window.confirm(confirm)) event.preventDefault();
  }

  useEffect(() => {
    if (state.error) {
      toast.error(state.error, { duration: 6500 });
    } else if (state.ok && toastOk && state.message) {
      toast.success(state.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  if (layout === "inline") {
    return (
      <form
        action={formAction}
        onSubmit={handleSubmit}
        className={cn("flex items-center gap-2", className)}
      >
        {children}
        <Button type="submit" variant={variant} size={buttonSize} disabled={pending}>
          {pending ? "…" : submitLabel}
        </Button>
      </form>
    );
  }

  return (
    <form action={formAction} onSubmit={handleSubmit} className={className}>
      {children}
      {state.temp ? (
        <div className="bg-secondary text-secondary-foreground mt-3 rounded-lg border px-3 py-2 text-sm">
          Contraseña temporal (solo se muestra una vez):{" "}
          <code className="bg-background/60 rounded px-1.5 py-0.5 font-mono select-all">{state.temp}</code>
        </div>
      ) : null}
      {state.link ? (
        <div className="bg-secondary text-secondary-foreground mt-3 rounded-lg border px-3 py-2 text-sm">
          Enlace de invitación (solo se muestra una vez; cópialo y envíalo por WhatsApp o correo):
          <code className="bg-background/60 mt-2 block rounded px-2 py-1 font-mono text-xs break-all select-all">
            {state.link}
          </code>
        </div>
      ) : null}
      <div className="mt-4 flex items-center gap-3">
        <Button type="submit" variant={variant} size={buttonSize} disabled={pending}>
          {pending ? pendingLabel : submitLabel}
        </Button>
      </div>
    </form>
  );
}
