import { Pool } from "pg";
import { prisma } from "@/lib/prisma-client";

// Publica un evento de tiempo real: lo persiste en `RealtimeEvent` (traza
// auditable) y lo difunde por `pg_notify` a los suscriptores SSE del panel.
// Prisma no puede deserializar el retorno `void` de pg_notify, así que la
// difusión usa el driver `pg` directamente (ya es dependencia del proyecto).
let pool: Pool | null = null;

function notifyPool(): Pool | null {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return null;
  if (!pool) {
    pool = new Pool({ connectionString, max: 2 });
    // Sin este manejador, un error de conexión (p. ej. al apagar la base) lanza
    // un 'error' no manejado y tumba el proceso.
    pool.on("error", () => {});
  }
  return pool;
}

export async function publishRealtimeEvent(input: {
  businessId: string;
  type: string;
  payload?: unknown;
}): Promise<void> {
  const event = await prisma.realtimeEvent.create({
    data: {
      businessId: input.businessId,
      type: input.type,
      payload: (input.payload ?? {}) as object,
    },
  });
  // El SSE solo difunde metadatos: nunca contenido de mensajes ni datos del
  // contacto. `conversationId` permite refrescar solo el hilo afectado.
  const payload = (input.payload ?? {}) as Record<string, unknown>;
  const conversationId =
    typeof payload.conversationId === "string" ? payload.conversationId : null;
  const message = JSON.stringify({
    id: event.id,
    businessId: event.businessId,
    type: event.type,
    conversationId,
  });
  const p = notifyPool();
  if (!p) return;
  await p.query("SELECT pg_notify('realtime', $1)", [message]).catch(() => {});
}
