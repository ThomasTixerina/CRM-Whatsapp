"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { changeOwnPasswordAction } from "@/server/actions/session";

export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState<{ error?: string }, FormData>(
    changeOwnPasswordAction,
    {},
  );

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="text-xl">Cambia tu contraseña</CardTitle>
        <CardDescription>
          Es tu primer inicio con una contraseña temporal. Elige una nueva de al menos 8 caracteres.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="current">Contraseña actual</Label>
            <Input id="current" name="current" type="password" required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="next">Contraseña nueva</Label>
            <Input id="next" name="next" type="password" required minLength={8} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="next2">Repite la contraseña nueva</Label>
            <Input id="next2" name="next2" type="password" required minLength={8} />
          </div>
          {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}
          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? "Guardando…" : "Guardar y continuar"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
