// Utilidades de fecha de la agenda (propuesta 0004, fase 3). Viven fuera de
// `server-only` para poder probarlas y reutilizarlas sin arrastrar la base de
// datos. Todas trabajan con la zona horaria del negocio.

export const AGENDA_FILTERS = ["all", "BOOKED", "CANCELLED"] as const;
export type AgendaFilter = (typeof AGENDA_FILTERS)[number];

export function parseAgendaFilter(value: unknown): AgendaFilter {
  return typeof value === "string" && (AGENDA_FILTERS as readonly string[]).includes(value)
    ? (value as AgendaFilter)
    : "all";
}

export function dateKeyInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function todayKey(timeZone: string): string {
  return dateKeyInTimeZone(new Date(), timeZone);
}

export function parseAgendaDate(value: unknown, timeZone: string): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T12:00:00.000Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value) {
      return value;
    }
  }
  return todayKey(timeZone);
}

export function addDays(dateKey: string, delta: number): string {
  const anchor = new Date(`${dateKey}T12:00:00.000Z`);
  anchor.setUTCDate(anchor.getUTCDate() + delta);
  return anchor.toISOString().slice(0, 10);
}

/** Etiqueta legible de un día de calendario, independiente de la zona. */
export function fmtAgendaDay(dateKey: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${dateKey}T12:00:00.000Z`));
}

export function fmtAgendaTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/** Valor para <input type="datetime-local"> en la zona del negocio. */
export function toDatetimeLocalValue(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

/**
 * Convierte un valor `datetime-local` (sin zona) a un instante UTC en la zona
 * del negocio. Itera dos veces para resolver el offset en cambios de horario.
 */
export function zonedLocalToUtc(value: string, timeZone: string): Date | null {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const guess = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );
  if (Number.isNaN(guess)) return null;

  const offsetAt = (instant: number): number => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(instant));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const hourValue = get("hour") === 24 ? 0 : get("hour");
    return (
      Date.UTC(get("year"), get("month") - 1, get("day"), hourValue, get("minute"), get("second")) -
      instant
    );
  };

  let instant = guess;
  for (let i = 0; i < 2; i += 1) {
    instant = guess - offsetAt(instant);
  }
  const result = new Date(instant);
  return Number.isNaN(result.getTime()) ? null : result;
}
