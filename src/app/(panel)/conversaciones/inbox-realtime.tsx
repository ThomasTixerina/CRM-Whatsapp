"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

// Se suscribe al SSE autenticado y refresca la bandeja cuando llega un evento.
// El payload solo trae metadatos; el contenido se recarga por el servidor.
// Si el SSE cae (por ejemplo, al reiniciar el dev), se reconecta y además hay
// un refresco periódico de respaldo para no perder mensajes.
export function InboxRealtime() {
  const router = useRouter();
  const [status, setStatus] = useState<"connecting" | "live" | "retry">("connecting");
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refresh = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;

    const scheduleRefresh = () => {
      if (refresh.current) clearTimeout(refresh.current);
      refresh.current = setTimeout(() => router.refresh(), 350);
    };

    const connect = () => {
      if (closed) return;
      setStatus("connecting");
      source = new EventSource("/api/realtime");
      source.onopen = () => setStatus("live");
      source.onmessage = () => {
        setStatus("live");
        scheduleRefresh();
      };
      source.onerror = () => {
        setStatus("retry");
        source?.close();
        source = null;
        if (!closed) retry.current = setTimeout(connect, 3000);
      };
    };

    connect();
    const poll = setInterval(() => router.refresh(), 30_000);

    return () => {
      closed = true;
      source?.close();
      if (retry.current) clearTimeout(retry.current);
      if (refresh.current) clearTimeout(refresh.current);
      clearInterval(poll);
    };
  }, [router]);

  const label = status === "live" ? "En vivo" : status === "retry" ? "Reconectando" : "Conectando";
  const dot =
    status === "live"
      ? "bg-emerald-500"
      : status === "retry"
        ? "bg-amber-500"
        : "bg-muted-foreground";

  return (
    <span
      className="text-muted-foreground inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"
      title="La bandeja se actualiza sola cuando entra o cambia una conversación"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}
