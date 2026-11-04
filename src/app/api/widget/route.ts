import { prisma } from "@/lib/db";
import { log } from "@/lib/log";
import { ingestWebMessage } from "@/server/channels/ingest";
import { isDomainAllowed } from "@/server/safety/allowlist";
import { createWindowLimiter } from "@/server/safety/rate-limit";

// Widget de chat web. Punto de entrada anónimo: valida el dominio (allowlist),
// limita por IP y por sesión, y encola un turno. Devuelve 403 si el origen no
// está listado (criterio 12).

const WINDOW_MS = 60_000;
const MAX_PER_IP = 20;
const MAX_PER_SESSION = 10;

// En producción con varias réplicas no se comparte; se documenta y se migra en
// la fase de escalado.
const ipLimiter = createWindowLimiter({ windowMs: WINDOW_MS, max: MAX_PER_IP });
const sessionLimiter = createWindowLimiter({ windowMs: WINDOW_MS, max: MAX_PER_SESSION });

export async function POST(request: Request): Promise<Response> {
  const business = await prisma.business.findFirst({ orderBy: { createdAt: "asc" } });
  if (!business) return new Response("not configured", { status: 503 });

  if (!isDomainAllowed(request.headers.get("origin"), business.allowedDomains)) {
    return new Response("forbidden", { status: 403 });
  }

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  if (ipLimiter.isLimited(ip)) return new Response("too many requests", { status: 429 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response("bad request", { status: 400 });
  }
  const text = typeof (body as { message?: unknown })?.message === "string" ? (body as { message: string }).message.trim() : "";
  const sessionId = typeof (body as { sessionId?: unknown })?.sessionId === "string" ? (body as { sessionId: string }).sessionId : undefined;
  if (!text) return new Response("bad request", { status: 400 });
  if (text.length > 2000) return new Response("too long", { status: 400 });

  // El sessionId lo envía el cliente: se trunca para usarlo como clave y el
  // límite por IP sigue cubriendo la rotación de sesiones.
  if (sessionId && sessionLimiter.isLimited(sessionId.slice(0, 128))) {
    return new Response("too many requests", { status: 429 });
  }

  try {
    await ingestWebMessage({ businessId: business.id, text, sessionId });
    return Response.json({ ok: true });
  } catch (error) {
    log.error({ error: error instanceof Error ? error.message : String(error) }, "ingesta del widget falló");
    return new Response("storage error", { status: 503 });
  }
}
