"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DAY_NAMES } from "@/lib/format";

export type HourRow = { day: number; open: string; close: string };

/**
 * Editor de horarios: filas libres, varios turnos por día. Serializa todo en
 * un campo oculto `hoursJson` que el server action valida.
 */
export function HoursEditor({ initial }: { initial: HourRow[] }) {
  const [rows, setRows] = useState<HourRow[]>(initial);

  function update(index: number, patch: Partial<HourRow>) {
    setRows((prev) => prev.map((row, ix) => (ix === index ? { ...row, ...patch } : row)));
  }

  return (
    <div className="space-y-2">
      <input type="hidden" name="hoursJson" value={JSON.stringify(rows)} />
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Sin horarios todavía. Agrega los tramos en que el negocio atiende.
        </p>
      ) : null}
      {rows.map((row, index) => (
        <div key={index} className="flex items-center gap-2">
          <select
            aria-label="Día"
            className="border-input bg-background h-9 w-36 rounded-lg border px-2 text-sm"
            value={row.day}
            onChange={(e) => update(index, { day: Number(e.target.value) })}
          >
            {DAY_NAMES.map((name, day) => (
              <option key={day} value={day}>
                {name}
              </option>
            ))}
          </select>
          <Input
            type="time"
            className="w-24"
            aria-label="Hora de apertura"
            value={row.open}
            onChange={(e) => update(index, { open: e.target.value })}
          />
          <span className="text-muted-foreground text-xs">a</span>
          <Input
            type="time"
            className="w-24"
            aria-label="Hora de cierre"
            value={row.close}
            onChange={(e) => update(index, { close: e.target.value })}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Quitar turno"
            onClick={() => setRows((prev) => prev.filter((_, ix) => ix !== index))}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setRows((prev) => [...prev, { day: 1, open: "09:00", close: "18:00" }])}
      >
        <Plus className="h-4 w-4" /> Agregar horario
      </Button>
      <p className="text-muted-foreground text-xs">
        Un fila por cada tramo continuo: por ejemplo 9:00–14:00 y 16:00–20:00 para dos turnos el mismo día.
      </p>
    </div>
  );
}
