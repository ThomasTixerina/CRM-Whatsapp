// Formato es-MX para lo que la UI muestra (lógica de presentación)
const TIME_ZONE = "America/Mexico_City";

export function fmtMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

export const DAY_NAMES = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];

export function fmtMoney(cents: number, currency = "MXN"): string {
  return new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency,
    minimumFractionDigits: cents % 100 === 0 ? 2 : 2,
  }).format(cents / 100);
}

export function fmtMoneyPerMillion(usdPerToken: number): string {
  if (usdPerToken === 0) return "Gratis";
  const raw = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(
    usdPerToken * 1_000_000,
  );
  return `US$${raw}`;
}

export function fmtDate(date: Date | string, withTime = true): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
    timeZone: TIME_ZONE,
  }).format(d);
}

/** Solo la hora, para las burbujas del hilo. */
export function fmtTime(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("es-MX", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  }).format(d);
}

export function fmtModelContext(tokens: number): string {
  return tokens >= 1_000_000 ? `${tokens / 1_000_000}M` : `${Math.round(tokens / 1000)}K`;
}

export function initCap(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Quita puntos finales para no duplicarlos al cerrar una frase («Dr. T.T.»). */
export function trimTrailingDots(text: string): string {
  return text.replace(/\.+$/, "");
}

/** «9:45» o «09:45» → minutos desde medianoche; null si es inválido. */
export function parseHHMM(raw: string): number | null {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes >= 0 && minutes <= 24 * 60 ? minutes : null;
}

/** Minutos → «09:45», el formato que exige <input type="time">. */
export function hhmm(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
