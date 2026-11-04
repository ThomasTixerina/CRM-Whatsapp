import type { BusinessHour } from "@/generated/prisma/client";

// Parámetros de agenda (criterio 8). Por ahora son constantes; más adelante
// pueden pasar a ajustes por negocio.
export const HORIZON_DAYS = 60;
export const MIN_ADVANCE_MINUTES = 60;
export const MARGIN_MINUTES = 15;

const WEEKDAY_TO_DAY: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

// Convierte un instante a día-de-semana (0=domingo) y minutos desde medianoche
// en la zona horaria del negocio.
export function toBusinessLocal(date: Date, timeZone: string): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hour12: false,
  }).formatToParts(date);

  let weekday = "";
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === "weekday") weekday = p.value;
    else if (p.type === "hour") hour = Number(p.value);
    else if (p.type === "minute") minute = Number(p.value);
  }
  const day = WEEKDAY_TO_DAY[weekday] ?? 0;
  const h = hour === 24 ? 0 : hour; // algunos motores devuelven 24:00
  return { day, minutes: h * 60 + minute };
}

// Valida un hueco propuesto contra el horario del negocio, el horizonte, la
// antelación mínima, el margen y las citas locales ya agendadas. El FreeBusy
// externo (Google Calendar) se suma en la Fase 3.
export function validateProposedSlot(input: {
  timezone: string;
  hours: BusinessHour[];
  existing: Array<{ startAt: Date; endAt: Date }>;
  startAt: Date;
  durationMinutes: number;
  now?: Date;
}): { ok: true } | { ok: false; reason: string } {
  const now = input.now ?? new Date();
  const endAt = new Date(input.startAt.getTime() + input.durationMinutes * 60_000);

  const horizonEnd = new Date(now.getTime() + HORIZON_DAYS * 24 * 3600 * 1000);
  if (input.startAt.getTime() < now.getTime() || input.startAt.getTime() > horizonEnd.getTime()) {
    return { ok: false, reason: "La fecha está fuera del horizonte de 60 días." };
  }
  if (input.startAt.getTime() - now.getTime() < MIN_ADVANCE_MINUTES * 60_000) {
    return { ok: false, reason: "Debe reservarse con al menos 60 minutos de antelación." };
  }

  const local = toBusinessLocal(input.startAt, input.timezone);
  const startMinutes = local.minutes;
  const endMinutes = startMinutes + input.durationMinutes;
  if (endMinutes > 24 * 60) {
    return { ok: false, reason: "La cita no puede cruzar la medianoche." };
  }

  const covered = input.hours
    .filter((h) => h.day === local.day)
    .some((h) => h.openMinutes <= startMinutes && endMinutes <= h.closeMinutes);
  if (!covered) {
    return { ok: false, reason: "Ese horario no está dentro del horario de atención." };
  }

  const startMargin = input.startAt.getTime() - MARGIN_MINUTES * 60_000;
  const endMargin = endAt.getTime() + MARGIN_MINUTES * 60_000;
  for (const ex of input.existing) {
    if (ex.endAt.getTime() > startMargin && ex.startAt.getTime() < endMargin) {
      return { ok: false, reason: "Ese hueco ya está ocupado o no deja margen suficiente." };
    }
  }

  return { ok: true };
}

// Fecha legible en la zona del negocio para devolver al modelo.
export function fmtSlot(startAt: Date, endAt: Date, timeZone: string): string {
  const date = new Intl.DateTimeFormat("es-MX", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(startAt);
  const start = new Intl.DateTimeFormat("es-MX", { timeZone, hour: "numeric", minute: "2-digit" }).format(startAt);
  const end = new Intl.DateTimeFormat("es-MX", { timeZone, hour: "numeric", minute: "2-digit" }).format(endAt);
  return `${date}, ${start} a ${end}`;
}
