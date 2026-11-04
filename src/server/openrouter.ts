import "server-only";
import { z } from "zod";
import { envConfig } from "@/lib/config";
import { prisma } from "@/lib/db";
import dns from "node:dns/promises";
import { isIP } from "node:net";

const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

let cache: { at: number; data: CachedModel[] } | null = null;

export type CachedModel = {
  id: string;
  name: string;
  contextLength: number;
  promptUsdPerToken: number;
  completionUsdPerToken: number;
};

export function defaultModel(): string {
  return envConfig().AI_MODEL;
}

async function withKey(): Promise<string | null> {
  const key = envConfig().OPENROUTER_API_KEY;
  return key && key.trim().length > 0 ? key.trim() : null;
}

export async function importCompatibleModels(): Promise<{ ok: boolean; error?: string; models?: CachedModel[] }> {
  const res = await fetch(`${OPENROUTER_BASE}/models`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) return { ok: false, error: `OpenRouter respondió ${res.status}` };
  const json = (await res.json()) as {
    data: Array<{
      id: string;
      name: string;
      context_length: number;
      pricing?: { prompt?: string; completion?: string };
      supported_parameters?: string[];
    }>;
  };
  const models: CachedModel[] = (json.data ?? [])
    .filter((m) => (m.supported_parameters ?? []).includes("tools"))
    .map((m) => ({
      id: m.id,
      name: m.name,
      contextLength: m.context_length ?? 0,
      promptUsdPerToken: Number(m.pricing?.prompt ?? "0"),
      completionUsdPerToken: Number(m.pricing?.completion ?? "0"),
    }));
  await prisma.modelCache.upsert({
    where: { id: "openrouter" },
    create: { id: "openrouter", payload: { models } as unknown as object },
    update: { payload: { models } as unknown as object },
  });
  cache = { at: Date.now(), data: models };
  return { ok: true, models };
}

export async function compatibleModels(): Promise<CachedModel[]> {
  if (cache && Date.now() - cache.at < 60 * 60 * 1000) return cache.data;
  const row = await prisma.modelCache.findUnique({ where: { id: "openrouter" } });
  const data = row?.payload as { models?: CachedModel[] } | undefined;
  if (data?.models?.length) {
    cache = { at: row?.fetchedAt?.getTime() ?? 0, data: data.models };
    // la caché de base vale una hora desde su guardado
    if (Date.now() - cache.at < 60 * 60 * 1000) return cache.data;
  }
  const fresh = await importCompatibleModels();
  if (fresh.ok && fresh.models) return fresh.models;
  return [];
}

export async function keyStatus(): Promise<
  { configured: boolean; balance?: number; unlimited?: boolean; error?: string }
> {
  const key = await withKey();
  if (!key) return { configured: false };
  try {
    const res = await fetch(`${OPENROUTER_BASE}/key`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { configured: true, error: `OpenRouter respondió ${res.status}` };
    const json = (await res.json()) as {
      data?: { limit?: number | null; usage?: number | null; is_free_tier?: boolean };
    };
    const data = json.data;
    if (data && data.limit != null) {
      return { configured: true, balance: Math.max(0, data.limit - (data.usage ?? 0)) };
    }
    return { configured: true, unlimited: true };
  } catch (error) {
    return { configured: true, error: error instanceof Error ? error.message : "Error" };
  }
}

// ---------------------------------------------------------------------------
// Chat / importación desde web
// ---------------------------------------------------------------------------

export type ChatResult = { ok: true; text: string } | { ok: false; error: string };

export async function chat(system: string, user: string, opts?: { json?: boolean; maxTokens?: number }): Promise<ChatResult> {
  const key = await withKey();
  if (!key) {
    return { ok: false, error: "Sin OPENROUTER_API_KEY. Configúrala en Ajustes → IA, o pégala en .env y reinicia." };
  }
  try {
    const res = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": envConfig().APP_URL,
        "X-Title": "Atiende",
      },
      body: JSON.stringify({
        model: defaultModel(),
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        max_tokens: opts?.maxTokens ?? 2000,
        ...(opts?.json ? { response_format: { type: "json_object" } } : {}),
      }),
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      return { ok: false, error: `OpenRouter ${res.status}: ${detail.slice(0, 200)}` };
    }
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = json.choices?.[0]?.message?.content ?? "";
    if (!text) return { ok: false, error: "Respuesta vacía del modelo" };
    return { ok: true, text };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Fallo de red" };
  }
}

// ---------------------------------------------------------------------------
// Protección SSRF: solo http(s), sin hosts internos, DNS resuelto y validado
// ---------------------------------------------------------------------------

export async function ssrfSafeUrl(raw: string): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const { hostname } = url;
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    return null;
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (!isPublicIp(rec.address)) return null;
    }
  } catch {
    return null;
  }
  return url.toString();
}

function isPublicIp(ip: string): boolean {
  const fam = isIP(ip);
  if (fam === 4) {
    const parts = ip.split(".").map(Number);
    const [a, b] = parts as [number, number];
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    return true;
  }
  if (fam === 6) {
    const low = ip.toLowerCase();
    if (low === "::1" || low === "::") return false;
    if (low.startsWith("fc") || low.startsWith("fd") || low.startsWith("fe80")) return false;
    return true;
  }
  return false;
}

const MAX_PAGE_BYTES = 800_000;

export async function fetchPageText(url: string): Promise<{ ok: true; text: string; links: string[] } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "AtiendeBot/1.0 (+contacto del sitio Dueño)" },
      signal: AbortSignal.timeout(20_000),
      redirect: "follow",
    });
    if (!res.ok) return { ok: false, error: `El sitio respondió ${res.status}` };
    const ctype = res.headers.get("content-type") ?? "";
    if (!ctype.includes("html")) return { ok: false, error: "La URL no devuelve HTML" };
    const buf = Buffer.from(await res.arrayBuffer()).subarray(0, MAX_PAGE_BYTES);
    return { ok: true, text: htmlToText(buf.toString("utf8")), links: extractLinks(buf.toString("utf8"), url) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "No se pudo descargar la página" };
  }
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 15_000);
}

function extractLinks(html: string, base: string): string[] {
  const baseHost = new URL(base).hostname;
  const out = new Set<string>();
  const re = /<a\s[^>]*href=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      const u = new URL(m[1]!, base);
      if (u.hostname !== baseHost || u.pathname === "/") continue;
      const keywords = ["servic", "precio", "tarifa", "contact", "nosot", "tratam", "agenda", "cita"];
      const text = (u.pathname + (u.search ?? "")).toLowerCase();
      if (keywords.some((k) => text.includes(k))) out.add(u.toString());
    } catch {
      // href relativo inválido
    }
  }
  return [...out].slice(0, 4);
}

// ---------------------------------------------------------------------------
// Propuesta estructurada de importación
// ---------------------------------------------------------------------------

export const ImportProposal = z.object({
  business: z.object({
    name: z.string().max(120),
    focus: z.string().max(2000),
    address: z.string().max(300).default(""),
    phone: z.string().max(40).default(""),
    website: z.string().max(300).default(""),
  }),
  hours: z
    .array(
      z.object({
        day: z.number().int().min(0).max(6),
        opens: z.string(),
        closes: z.string(),
      }),
    )
    .default([]),
  services: z
    .array(
      z.object({
        name: z.string().max(120),
        description: z.string().max(500),
        durationMinutes: z.number().int().min(5).max(600),
        priceFrom: z.string().max(40).optional(),
        requiresEvaluation: z.boolean().default(false),
      }),
    )
    .max(30)
    .default([]),
  faqs: z.array(z.object({ question: z.string().max(200), answer: z.string().max(800) })).max(20).default([]),
});

export type ImportProposal = z.infer<typeof ImportProposal>;

const IMPORT_SYSTEM = `Recibes el texto de la página de un negocio local. Tu trabajo es extraer su oferta para un panel de asistente virtual.
Debes responder SOLO con JSON válido, sin explicaciones, con esta forma exacta:
{"business":{"name":"","focus":"","address":"","phone":"","website":""},
"hours":[{"day":0,"opens":"09:00","closes":"20:00"}],
"services":[{"name":"","description":"","durationMinutes":30,"priceFrom":"","requiresEvaluation":false}],
"faqs":[{"question":"","answer":""}]}
Reglas:
- "day" es 0=domingo, 1=lunes… 6=sábado (usa 0-6 según el horario en el texto).
- "durationMinutes" estimado razonable por tipo de servicio (15-90). Si no hay dato, usa 30.
- "priceFrom" describe precio o "desde"; si no aparece, omito.
- "requiresEvaluation" true si el servicio exige valoración previa (implantes, ortodoncia, etc.).
- Solo inventa cuando el texto sigue siendo ambiguo, y describe en "focus" qué se sabe. Máx. 15 servicios y 12 faqs.
- Si la página es de un negocio genérico, extrae su dirección y teléfono reales si están.`;

export async function proposeFromWeb(mainUrl: string, extraUrls: string[]) {
  const main = await fetchPageText(mainUrl);
  if (!main.ok) return { ok: false as const, error: main.error };
  const parts: string[] = [`URL principal:\n${mainUrl}\n\n${main.text}`];
  for (const extra of extraUrls.slice(0, 4)) {
    const page = await fetchPageText(extra);
    if (page.ok) parts.push(`Otra página (${extra}):\n${page.text.slice(0, 8_000)}`);
  }
  const result = await chat(IMPORT_SYSTEM, parts.join("\n\n---\n\n"), { json: true, maxTokens: 3000 });
  if (!result.ok) return { ok: false as const, error: result.error };
  try {
    const cleaned = stripJsonPayload(result.text);
    const proposal = ImportProposal.parse(JSON.parse(cleaned));
    return { ok: true as const, proposal };
  } catch (error) {
    return { ok: false as const, error: `El modelo no devolvió JSON válido: ${error instanceof Error ? error.message : "?"}` };
  }
}

function stripJsonPayload(text: string): string {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fence ? fence[1]! : text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  return start >= 0 && end > start ? raw.slice(start, end + 1) : raw;
}
