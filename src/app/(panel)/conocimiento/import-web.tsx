"use client";

import { useActionState, useEffect, useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { importFromWebAction, saveImportedAction } from "@/server/actions/knowledge";
import { toast } from "sonner";

type ImportResult = { ok?: boolean; error?: string; proposal?: string };
type Summary = { name: string; services: number; faqs: number; hours: number };
const checkCls = "h-4 w-4 accent-[var(--primary)]";

export function ImportWeb() {
  const [state, formAction, pending] = useActionState<ImportResult, FormData>(importFromWebAction, {});
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    if (state.error) toast.error(state.error, { duration: 8000 });
  }, [state]);

  const proposal = state.proposal && state.proposal !== dismissed ? state.proposal : null;

  let summary: Summary | null = null;
  if (proposal) {
    try {
      const p = JSON.parse(proposal) as {
        business?: { name?: string };
        services?: unknown[];
        faqs?: unknown[];
        hours?: unknown[];
      };
      summary = {
        name: p.business?.name ?? "—",
        services: p.services?.length ?? 0,
        faqs: p.faqs?.length ?? 0,
        hours: p.hours?.length ?? 0,
      };
    } catch {
      // propuesta corrupta: la UI cae de vuelta a no mostrarla
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Importar desde la web</CardTitle>
        <CardDescription>
          Pega la URL pública del sitio del negocio. La IA lee la página y propone datos, horarios, servicios y
          preguntas; tú eliges qué guardar. Requiere la clave de OpenRouter.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form action={formAction} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="import-url">URL del sitio</Label>
            <Input id="import-url" name="url" type="url" placeholder="https://clinicadental.mx" required />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? "Leyendo la página…" : "Analizar"}
          </Button>
        </form>

        {proposal && summary ? (
          <div className="border-t pt-4">
            <p className="mb-3 text-sm">
              Propuesta para <strong>{summary.name}</strong>: {summary.services} servicios, {summary.faqs} preguntas y{" "}
              {summary.hours} tramos de horario. Revisa y desmarca lo que no quieras.
            </p>
            <ActionForm action={saveImportedAction} submitLabel="Guardar selección">
              <input type="hidden" name="proposal" value={proposal} />
              <div className="grid gap-2.5 text-sm sm:grid-cols-2">
                <label className="flex items-center gap-2.5">
                  <input type="checkbox" name="includeBusiness" defaultChecked className={checkCls} />
                  Datos del negocio (nombre, giro, dirección, contacto)
                </label>
                <label className="flex items-center gap-2.5">
                  <input type="checkbox" name="includeHours" defaultChecked className={checkCls} />
                  Horario de atención
                </label>
                <label className="flex items-center gap-2.5">
                  <input type="checkbox" name="includeServices" defaultChecked className={checkCls} />
                  Servicios con duración y precio
                </label>
                <label className="flex items-center gap-2.5">
                  <input type="checkbox" name="includeFaqs" defaultChecked className={checkCls} />
                  Preguntas frecuentes
                </label>
              </div>
              <button
                type="button"
                onClick={() => setDismissed(state.proposal ?? null)}
                className="text-muted-foreground text-sm hover:text-foreground hover:underline"
              >
                Descartar propuesta
              </button>
            </ActionForm>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
