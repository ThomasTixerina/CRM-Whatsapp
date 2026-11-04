"use client";

import { useMemo, useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveModelAction } from "@/server/actions/settings";
import { fmtMoneyPerMillion, fmtModelContext } from "@/lib/format";

export type ModelInfo = {
  id: string;
  name: string;
  contextLength: number;
  promptUsdPerToken: number;
  completionUsdPerToken: number;
};

type Props = {
  models: ModelInfo[];
  current: string;
};

export function ModelPicker({ models, current }: Props) {
  const [selected, setSelected] = useState(current);
  const info = useMemo(() => models.find((m) => m.id === selected), [models, selected]);

  // Conversación típica: ~2 500 tokens de entrada (prompt + historial)
  // y ~400 de salida.
  const perConversation = info
    ? info.promptUsdPerToken * 2_500 + info.completionUsdPerToken * 400
    : null;

  return (
    <ActionForm action={saveModelAction} submitLabel="Guardar modelo">
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="model-input">Modelo</Label>
          <Input
            id="model-input"
            name="aiModel"
            list="model-options"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            placeholder="anthropic/claude-haiku-5.5"
          />
          <datalist id="model-options">
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </datalist>
          <p className="text-muted-foreground text-xs">
            Escribe para buscar entre los modelos compatibles con herramientas (llamadas de función).
          </p>
        </div>

        {info ? (
          <div className="bg-muted/50 grid gap-1 rounded-lg p-3 text-sm">
            <span className="font-medium">{info.name}</span>
            <span className="text-muted-foreground">
              Contexto {fmtModelContext(info.contextLength)} · Entrada {fmtMoneyPerMillion(info.promptUsdPerToken)}/1M ·
              Salida {fmtMoneyPerMillion(info.completionUsdPerToken)}/1M
            </span>
            {perConversation != null ? (
              <span className="text-muted-foreground">
                Conversación típica (2 500 in / 400 out): ≈ US$ {perConversation.toFixed(5)} · 1 000 conversaciones: ≈ US${" "}
                {(perConversation * 1_000).toFixed(2)}
              </span>
            ) : null}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {models.length === 0
              ? "Sin catálogo todavía: abajo puedes actualizarlo (necesita internet, no clave)."
              : "El modelo escrito no está en el catálogo actual; revisa el nombre."}
          </p>
        )}
      </div>
    </ActionForm>
  );
}
