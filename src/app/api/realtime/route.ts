import { Client } from "pg";
import { getSessionUser } from "@/server/auth";

// SSE del panel. Un solo `LISTEN realtime` por proceso comparte la conexión
// entre todas las pestañas; cada suscriptor recibe solo los eventos de su
// negocio. El evento solo lleva metadatos (nunca contenido de mensajes).
export const dynamic = "force-dynamic";

type Subscriber = {
  controller: ReadableStreamDefaultController<Uint8Array>;
  businessId: string;
};

const encoder = new TextEncoder();
const subscribers = new Set<Subscriber>();

let client: Client | null = null;
let connecting: Promise<Client | null> | null = null;
let ping: ReturnType<typeof setInterval> | null = null;

function closeAll(): void {
  for (const subscriber of subscribers) {
    try {
      subscriber.controller.close();
    } catch {
      // ya estaba cerrado
    }
  }
  subscribers.clear();
  if (ping) clearInterval(ping);
  ping = null;
  const current = client;
  client = null;
  current?.end().catch(() => {});
}

function broadcast(payload: string): void {
  let businessId: string | undefined;
  try {
    businessId = (JSON.parse(payload) as { businessId?: string }).businessId;
  } catch {
    return;
  }

  for (const subscriber of subscribers) {
    if (subscriber.businessId !== businessId) continue;
    try {
      subscriber.controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
    } catch {
      subscribers.delete(subscriber);
    }
  }
}

async function ensureListener(connectionString: string): Promise<Client | null> {
  if (client) return client;
  if (connecting) return connecting;

  connecting = (async () => {
    const connection = new Client({ connectionString });
    connection.on("notification", (message) => {
      if (message.channel === "realtime" && message.payload) broadcast(message.payload);
    });
    connection.on("error", () => {
      // Si la base cierra la conexión, se sueltan los streams para que
      // EventSource vuelva a conectar y se cree un listener nuevo.
      closeAll();
    });

    await connection.connect();
    await connection.query("LISTEN realtime");
    client = connection;

    if (!ping) {
      ping = setInterval(() => {
        for (const subscriber of subscribers) {
          try {
            subscriber.controller.enqueue(encoder.encode(": ping\n\n"));
          } catch {
            subscribers.delete(subscriber);
          }
        }
      }, 15_000);
    }

    return connection;
  })()
    .catch(() => null)
    .finally(() => {
      connecting = null;
    });

  return connecting;
}

export async function GET(): Promise<Response> {
  const user = await getSessionUser();
  if (!user?.membership) return new Response("unauthorized", { status: 401 });
  const businessId = user.membership.businessId;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return new Response("not configured", { status: 503 });

  let subscriber: Subscriber | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const listener = await ensureListener(connectionString);
      if (!listener) {
        controller.error(new Error("realtime no disponible"));
        return;
      }
      subscriber = { controller, businessId };
      subscribers.add(subscriber);
      controller.enqueue(encoder.encode(": connected\n\n"));
    },
    cancel() {
      if (subscriber) subscribers.delete(subscriber);
      if (subscribers.size === 0) closeAll();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
