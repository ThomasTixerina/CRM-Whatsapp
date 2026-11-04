import { Client } from "pg";

// SSE del panel: se suscribe a `LISTEN realtime` y reenvía los eventos que
// publica el worker o el web. Usa una conexión dedicada de `pg`.
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return new Response("not configured", { status: 503 });

  const encoder = new TextEncoder();
  let client: Client | null = null;
  let ping: ReturnType<typeof setInterval> | null = null;

  const cleanup = async () => {
    if (ping) clearInterval(ping);
    ping = null;
    if (client) {
      const c = client;
      client = null;
      await c.end().catch(() => {});
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      client = new Client({ connectionString });
      client.on("notification", (msg) => {
        if (msg.channel === "realtime" && msg.payload) {
          try {
            controller.enqueue(encoder.encode(`data: ${msg.payload}\n\n`));
          } catch {
            // el stream pudo cerrarse
          }
        }
      });
      try {
        await client.connect();
        await client.query("LISTEN realtime");
        ping = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(`: ping\n\n`));
          } catch {
            // ignorar si ya cerró
          }
        }, 15_000);
      } catch (error) {
        controller.error(error instanceof Error ? error : new Error(String(error)));
      }
    },
    cancel() {
      void cleanup();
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
