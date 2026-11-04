"use client";

import { ActionForm } from "@/components/action-form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { requestAccessAction } from "./actions";

export function AccessRequestForm({ defaultName }: { defaultName: string }) {
  return (
    <ActionForm action={requestAccessAction} submitLabel="Solicitar acceso" pendingLabel="Enviando…">
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="name">Tu nombre</Label>
          <Input id="name" name="name" defaultValue={defaultName} placeholder="Nombre y apellido" required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="message">¿Para qué necesitas acceso? (opcional)</Label>
          <Textarea
            id="message"
            name="message"
            rows={3}
            placeholder="Trabajo en recepción de la clínica…"
          />
        </div>
      </div>
    </ActionForm>
  );
}
