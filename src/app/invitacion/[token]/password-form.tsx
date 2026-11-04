"use client";

import { ActionForm } from "@/components/action-form";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { acceptInvitationWithPasswordAction } from "./actions";

export function InvitationPasswordForm({
  token,
  defaultName,
  googleEnabled,
}: {
  token: string;
  defaultName: string;
  googleEnabled: boolean;
}) {
  return (
    <div className="space-y-5">
      {googleEnabled ? (
        <>
          <a
            href={`/api/auth/google/start?invite=${encodeURIComponent(token)}`}
            className={buttonVariants({ variant: "outline", size: "lg", className: "w-full" })}
          >
            Continuar con Google
          </a>

          <div className="flex items-center gap-3">
            <span className="bg-border h-px flex-1" />
            <span className="text-muted-foreground text-xs">o crea una contraseña</span>
            <span className="bg-border h-px flex-1" />
          </div>
        </>
      ) : null}

      <ActionForm action={acceptInvitationWithPasswordAction} submitLabel="Aceptar invitación">
        <input type="hidden" name="token" value={token} />
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="name">Tu nombre</Label>
            <Input id="name" name="name" defaultValue={defaultName} placeholder="Nombre y apellido" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Contraseña</Label>
            <Input id="password" name="password" type="password" minLength={8} required autoComplete="new-password" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm">Repite la contraseña</Label>
            <Input id="confirm" name="confirm" type="password" minLength={8} required autoComplete="new-password" />
          </div>
        </div>
      </ActionForm>
    </div>
  );
}
