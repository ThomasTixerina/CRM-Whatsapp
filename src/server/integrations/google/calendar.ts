import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import { loadAccessToken } from "@/server/integrations/google/oauth";

// Google Calendar v3 (Fase 3): escritura real de eventos con iCalUID
// determinístico, FreeBusy para validar huecos y cancelación al borrar un
// contacto (ADR-0004 y criterio 17). Las funciones de bajo nivel reciben un
// access token para poder probarlas sin red ni base de datos; los envoltorios
// por negocio cargan/refrescan el token cifrado (ADR-0005).

const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const CALENDAR_ID = "primary"; // cuenta central del negocio
const REQUEST_TIMEOUT_MS = 20_000;

export type BusyInterval = { startAt: Date; endAt: Date };

export type CalendarEventInput = {
  iCalUID: string;
  summary: string;
  description?: string;
  startAt: Date;
  endAt: Date;
  timezone: string;
};

type GoogleError = { ok: false; error: string; notFound?: boolean };
type GoogleOk<T> = { ok: true } & T;

// `fetch` rechaza ante fallos de red/DNS/timeout; Calendar se trata como
// best-effort (ADR-0009), así que se convierte en un resultado tipado en vez de
// dejar que la excepción rompa el turno o el borrado.
async function googleRequest(
  url: string,
  init: RequestInit,
  service: string,
): Promise<{ ok: true; response: Response } | GoogleError> {
  try {
    return { ok: true, response: await fetch(url, init) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "sin conexión";
    return { ok: false, error: `${service}: ${detail}` };
  }
}

function authHeaders(accessToken: string, extra?: HeadersInit): HeadersInit {
  return { Authorization: `Bearer ${accessToken}`, ...(extra ?? {}) };
}

async function errorFrom(res: Response, service: string): Promise<string> {
  const detail = await res.text().catch(() => "");
  return `${service} respondió ${res.status}: ${detail.slice(0, 200)}`;
}

/** Cuerpo del evento; separado para testear el contrato sin llamar a Google. */
export function buildEventResource(input: CalendarEventInput): Record<string, unknown> {
  return {
    iCalUID: input.iCalUID,
    summary: input.summary,
    description: input.description ?? "",
    start: { dateTime: input.startAt.toISOString(), timeZone: input.timezone },
    end: { dateTime: input.endAt.toISOString(), timeZone: input.timezone },
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 60 }] },
  };
}

/** Busca un evento por iCalUID (para resolver el 409 de un reintento). */
export async function findEventByICalUID(
  accessToken: string,
  calendarId: string,
  iCalUID: string,
): Promise<GoogleOk<{ eventId: string }> | GoogleError> {
  const params = new URLSearchParams({ iCalUID, maxResults: "1", singleEvents: "true" });
  const url = `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`;
  const req = await googleRequest(
    url,
    { headers: authHeaders(accessToken), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    "Google Calendar",
  );
  if (!req.ok) return req;
  const res = req.response;
  if (!res.ok) return { ok: false, error: await errorFrom(res, "Google Calendar") };

  const body = (await res.json()) as { items?: Array<{ id?: string }> };
  const eventId = body.items?.[0]?.id;
  if (!eventId) return { ok: false, error: "No se encontró el evento con ese iCalUID.", notFound: true };
  return { ok: true, eventId };
}

/**
 * Inserta un evento con iCalUID fijo. Si Google responde 409 (el identificador
 * ya existe), recupera el evento existente: reintentos no duplican (criterio 7).
 */
export async function insertEvent(
  accessToken: string,
  calendarId: string,
  input: CalendarEventInput,
): Promise<GoogleOk<{ eventId: string; created: boolean }> | GoogleError> {
  const url =
    `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events` +
    `?sendUpdates=none&supportsAttachments=false`;
  const req = await googleRequest(
    url,
    {
      method: "POST",
      headers: authHeaders(accessToken, { "Content-Type": "application/json" }),
      body: JSON.stringify(buildEventResource(input)),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
    "Google Calendar",
  );
  if (!req.ok) return req;
  const res = req.response;

  if (res.status === 409) {
    const existing = await findEventByICalUID(accessToken, calendarId, input.iCalUID);
    if (existing.ok) return { ok: true, eventId: existing.eventId, created: false };
    return { ok: false, error: `Conflicto de iCalUID y no se pudo recuperar el evento: ${existing.error}` };
  }
  if (!res.ok) return { ok: false, error: await errorFrom(res, "Google Calendar") };

  const body = (await res.json()) as { id?: string };
  if (!body.id) return { ok: false, error: "Google Calendar no devolvió el id del evento." };
  return { ok: true, eventId: body.id, created: true };
}

/** Cancela un evento. 404/410 cuentan como éxito (ya no existe). */
export async function cancelEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
): Promise<{ ok: true } | GoogleError> {
  const url =
    `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}` +
    `?sendUpdates=none`;
  const req = await googleRequest(
    url,
    { method: "DELETE", headers: authHeaders(accessToken), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    "Google Calendar",
  );
  if (!req.ok) return req;
  const res = req.response;
  if (res.status === 404 || res.status === 410) return { ok: true };
  if (!res.ok) return { ok: false, error: await errorFrom(res, "Google Calendar") };
  return { ok: true };
}

/** Consulta intervalos ocupados en el calendario del negocio. */
export async function queryFreeBusy(
  accessToken: string,
  input: { calendarId: string; timeMin: Date; timeMax: Date; timezone: string },
): Promise<GoogleOk<{ busy: BusyInterval[] }> | GoogleError> {
  const req = await googleRequest(
    `${CALENDAR_API}/freeBusy`,
    {
      method: "POST",
      headers: authHeaders(accessToken, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        timeMin: input.timeMin.toISOString(),
        timeMax: input.timeMax.toISOString(),
        timeZone: input.timezone,
        items: [{ id: input.calendarId }],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
    "Google FreeBusy",
  );
  if (!req.ok) return req;
  const res = req.response;
  if (!res.ok) return { ok: false, error: await errorFrom(res, "Google FreeBusy") };

  const body = (await res.json()) as {
    calendars?: Record<string, { busy?: Array<{ start?: string; end?: string }>; errors?: unknown[] }>;
  };
  const entry = body.calendars?.[input.calendarId] ?? Object.values(body.calendars ?? {})[0];
  if (entry?.errors?.length) {
    return { ok: false, error: "Google FreeBusy devolvió errores para el calendario." };
  }

  const busy: BusyInterval[] = [];
  for (const interval of entry?.busy ?? []) {
    if (!interval.start || !interval.end) continue;
    const startAt = new Date(interval.start);
    const endAt = new Date(interval.end);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) continue;
    busy.push({ startAt, endAt });
  }
  return { ok: true, busy };
}

// ---------------------------------------------------------------------------
// Envoltorios por negocio (cargan el token cifrado y refrescan si hace falta)
// ---------------------------------------------------------------------------

export type CalendarSyncResult =
  | { ok: true; eventId: string; created: boolean }
  | { ok: false; error: string; skipped?: boolean };

/**
 * Sincroniza una cita local con Calendar. Idempotente: si ya tiene
 * `googleEventId` no vuelve a escribir. Se llama al confirmar y en reintentos.
 * No bloquea la confirmación local si Google falla: la cita ya existe y el
 * siguiente reintento vuelve a intentar la sincronización.
 */
export async function syncAppointmentToCalendar(appointmentId: string): Promise<CalendarSyncResult> {
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      business: { select: { id: true, name: true, timezone: true, safeMode: true } },
      contact: { select: { name: true, phone: true } },
      service: { select: { name: true } },
    },
  });
  if (!appointment) return { ok: false, error: "Cita no encontrada." };
  if (appointment.googleEventId) {
    return { ok: true, eventId: appointment.googleEventId, created: false };
  }
  if (appointment.business.safeMode) {
    return { ok: false, error: "Modo seguro activo: no se escribe en Calendar.", skipped: true };
  }

  const token = await loadAccessToken(appointment.businessId);
  if (!token.ok) return { ok: false, error: token.error, skipped: true };

  const contactLine = [appointment.contact?.name, appointment.contact?.phone]
    .filter(Boolean)
    .join(" · ");
  const description = [
    contactLine ? `Cliente: ${contactLine}` : "",
    appointment.service?.name ? `Servicio: ${appointment.service.name}` : "",
    "Reservado por atiende.",
  ]
    .filter(Boolean)
    .join("\n");

  const result = await insertEvent(token.accessToken, CALENDAR_ID, {
    iCalUID: appointment.iCalUID,
    summary: appointment.service?.name
      ? `Cita: ${appointment.service.name}`
      : `Cita: ${appointment.business.name}`,
    description,
    startAt: appointment.startAt,
    endAt: appointment.endAt,
    timezone: appointment.business.timezone,
  });

  if (!result.ok) {
    log.warn({ appointmentId, businessId: appointment.businessId }, "no se pudo crear el evento en Calendar");
    return result;
  }

  await prisma.appointment.update({
    where: { id: appointment.id },
    data: { googleEventId: result.eventId },
  });
  return result;
}

/**
 * Mueve el evento de una cita a su nuevo horario. Si la cita todavía no tiene
 * evento (p. ej. se confirmó sin Calendar), lo crea. Igual que el alta, es
 * best-effort: la cita local ya quedó reprogramada y un reintento vuelve a
 * sincronizar.
 */
export async function updateAppointmentEventTime(
  appointmentId: string,
): Promise<CalendarSyncResult> {
  const appointment = await prisma.appointment.findUnique({
    where: { id: appointmentId },
    include: {
      business: { select: { id: true, name: true, timezone: true, safeMode: true } },
      contact: { select: { name: true, phone: true } },
      service: { select: { name: true } },
    },
  });
  if (!appointment) return { ok: false, error: "Cita no encontrada." };
  if (appointment.business.safeMode) {
    return { ok: false, error: "Modo seguro activo: no se escribe en Calendar.", skipped: true };
  }
  if (!appointment.googleEventId) {
    return syncAppointmentToCalendar(appointmentId);
  }

  const token = await loadAccessToken(appointment.businessId);
  if (!token.ok) return { ok: false, error: token.error, skipped: true };

  const contactLine = [appointment.contact?.name, appointment.contact?.phone]
    .filter(Boolean)
    .join(" · ");
  const description = [
    contactLine ? `Cliente: ${contactLine}` : "",
    appointment.service?.name ? `Servicio: ${appointment.service.name}` : "",
    "Reservado por atiende.",
  ]
    .filter(Boolean)
    .join("\n");

  const url =
    `${CALENDAR_API}/calendars/${encodeURIComponent(CALENDAR_ID)}/events/` +
    `${encodeURIComponent(appointment.googleEventId)}?sendUpdates=none`;
  const req = await googleRequest(
    url,
    {
      method: "PATCH",
      headers: authHeaders(token.accessToken, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        summary: appointment.service?.name
          ? `Cita: ${appointment.service.name}`
          : `Cita: ${appointment.business.name}`,
        description,
        start: {
          dateTime: appointment.startAt.toISOString(),
          timeZone: appointment.business.timezone,
        },
        end: {
          dateTime: appointment.endAt.toISOString(),
          timeZone: appointment.business.timezone,
        },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
    "Google Calendar",
  );
  if (!req.ok) return req;
  if (!req.response.ok) {
    log.warn(
      { appointmentId, businessId: appointment.businessId },
      "no se pudo mover el evento en Calendar",
    );
    return { ok: false, error: await errorFrom(req.response, "Google Calendar") };
  }

  return { ok: true, eventId: appointment.googleEventId, created: false };
}

/** Cancela el evento de una cita; usado por el borrado de contacto. */
export async function cancelAppointmentEvent(input: {
  businessId: string;
  googleEventId?: string | null;
  iCalUID: string;
}): Promise<{ ok: true; cancelled: boolean } | GoogleError> {
  const token = await loadAccessToken(input.businessId);
  if (!token.ok) return { ok: false, error: token.error };

  let eventId = input.googleEventId ?? null;
  if (!eventId) {
    // Sin googleEventId pudo quedar un evento huérfano si el proceso murió
    // entre el insert en Google y el update local: se busca por iCalUID.
    const found = await findEventByICalUID(token.accessToken, CALENDAR_ID, input.iCalUID);
    if (!found.ok) {
      if (found.notFound) return { ok: true, cancelled: false };
      return found;
    }
    eventId = found.eventId;
  }

  const result = await cancelEvent(token.accessToken, CALENDAR_ID, eventId);
  if (!result.ok) return result;
  return { ok: true, cancelled: true };
}

/** FreeBusy del calendario central, si el negocio tiene Google conectado. */
export async function fetchExternalBusy(input: {
  businessId: string;
  timeMin: Date;
  timeMax: Date;
  timezone: string;
}): Promise<GoogleOk<{ busy: BusyInterval[] }> | GoogleError> {
  const token = await loadAccessToken(input.businessId);
  if (!token.ok) return { ok: false, error: token.error };
  return queryFreeBusy(token.accessToken, {
    calendarId: CALENDAR_ID,
    timeMin: input.timeMin,
    timeMax: input.timeMax,
    timezone: input.timezone,
  });
}
