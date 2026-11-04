import pino from "pino";

// Regla de casa: nunca contenido de mensajes, tokens ni PII dentro del log (ADR-0006)
export const log = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: [
      "token", "*.token", "password", "passwordHash", "authorization",
      "headers.authorization", "apiKey", "*.apiKey",
    ],
    censor: "[redactado]",
  },
  base: undefined,
});
