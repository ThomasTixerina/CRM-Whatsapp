import "server-only";
import { z } from "zod";

const schema = z.object({
  APP_URL: z.string().url().default("http://localhost:3000"),
  OPENROUTER_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default("deepseek/deepseek-v4.1-flash"),
  SEED_DEMO: z.string().default("false"),
  DEMO_MODE: z.string().default("false"),
  ENCRYPTION_KEY: z.string().optional(),
  YCLOUD_WEBHOOK_SECRET: z.string().optional(),
  YCLOUD_API_KEY: z.string().optional(),
  WHATSAPP_BAILEYS_ENABLED: z.string().default("false"),
  HEALTH_WEBHOOK_URL: z.string().optional(),
  // Cliente de Google Calendar (integración del negocio).
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().optional(),
  // Cliente de Google Identidad (login). Separado a propósito: iniciar sesión
  // no debe conceder acceso al calendario de la clínica.
  GOOGLE_AUTH_CLIENT_ID: z.string().optional(),
  GOOGLE_AUTH_CLIENT_SECRET: z.string().optional(),
  GOOGLE_AUTH_REDIRECT_URI: z.string().optional(),
  // Firma de la cookie temporal del flujo OIDC. Si falta, se usa ENCRYPTION_KEY.
  AUTH_SECRET: z.string().optional(),
  // invite = solo invitación; approval = solicitud con aprobación del admin;
  // open = alta automática como lector (pensado para SaaS multi-clínica).
  REGISTRATION_MODE: z.enum(["invite", "approval", "open"]).default("approval"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

type Env = z.infer<typeof schema>;

let cached: Env | null = null;

/** Config leída al vuelo: `next dev` puede recargar el entorno caliente. */
export function envConfig(): Env {
  cached ??= schema.parse(process.env);
  return cached;
}

export function isOpenRouterConfigured(): boolean {
  return Boolean(envConfig().OPENROUTER_API_KEY);
}

export const NODE_ENV = () => envConfig().NODE_ENV;
