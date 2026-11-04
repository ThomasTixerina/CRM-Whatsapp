"use client";

import { useEffect, useState } from "react";
import { Radio } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ActionForm } from "@/components/action-form";
import { resetBaileysSessionAction } from "@/server/actions/channels";

// Tarjeta del canal de pruebas. Se refresca sola mientras no haya sesión: el QR
// rota cada ~20 s y el estado cambia en el worker sin recargar la página.

export type BaileysPayload = {
  state: string;
  detail: string | null;
  updatedAt: string | null;
  qrDataUrl: string | null;
};

const STATE_LABEL: Record<string, string> = {
  connected: "Conectado",
  connecting: "Conectando",
  qr: "Esperando escaneo",
  disconnected: "Desconectado",
  logged_out: "Sesión cerrada",
  error: "Error",
};

const STATE_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  connected: "secondary",
  qr: "default",
  error: "destructive",
  logged_out: "destructive",
};

export function BaileysCard({ initial }: { initial: BaileysPayload }) {
  const [status, setStatus] = useState(initial);
  const live = status.state !== "connected" && status.state !== "logged_out";

  useEffect(() => {
    if (!live) return;

    let cancelled = false;
    const tick = async () => {
      try {
        const response = await fetch("/api/channels/baileys", { cache: "no-store" });
        if (!response.ok) return;
        const next = (await response.json()) as BaileysPayload;
        if (!cancelled) setStatus(next);
      } catch {
        // Red intermitente: el siguiente tick reintenta.
      }
    };

    void tick();
    const id = setInterval(tick, 3_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [live]);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
            <Radio className="h-5 w-5" />
          </div>
          <Badge variant={STATE_VARIANT[status.state] ?? "outline"}>
            {STATE_LABEL[status.state] ?? status.state}
          </Badge>
        </div>
        <CardTitle className="mt-2 text-base">WhatsApp de pruebas (Baileys)</CardTitle>
        <CardDescription>
          Canal no oficial con un chip desechable. No uses tu número principal: existe riesgo de
          bloqueo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {status.qrDataUrl ? (
          <div className="space-y-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={status.qrDataUrl}
              alt="QR para vincular WhatsApp"
              className="mx-auto h-56 w-56 rounded-lg bg-white p-2"
            />
            <p className="text-muted-foreground text-xs">
              WhatsApp › Dispositivos vinculados › Vincular dispositivo. El QR caduca en cerca de un
              minuto y se renueva solo.
            </p>
          </div>
        ) : null}

        {status.detail ? <p className="text-muted-foreground text-xs">{status.detail}</p> : null}

        {status.state === "connected" ? (
          <p className="text-muted-foreground text-xs">
            Escribe al número conectado desde otro teléfono: el asistente responde por ahí.
          </p>
        ) : (
          <div className="border-t pt-3">
            <ActionForm
              action={resetBaileysSessionAction}
              submitLabel="Borrar sesión local"
              pendingLabel="Borrando…"
              variant="outline"
              buttonSize="sm"
            />
            <p className="text-muted-foreground mt-2 text-xs">
              Úsalo si la sesión quedó inservible, por ejemplo después de cerrarla desde el
              teléfono. El worker pedirá un QR nuevo.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
