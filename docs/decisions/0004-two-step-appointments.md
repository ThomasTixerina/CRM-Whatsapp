# 0004 — Citas en dos pasos con token de confirmación

**Date:** 2026-10-27
**Status:** Accepted
**Deciders:** Dr. Tomás Tijerina, Architect Agent
**Proposal:** [0001 — Atiende](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

El asistente agenda en Google Calendar, su escritura es real y apunta al negocio
del cliente. Un modelo de lenguaje puede agendar sin que el exista consentimiento
del cliente (inventar el "sí"), y un reintento puede duplicar el evento en
Calendar. Ambos fallos llegan al cliente real y cuestan confianza.

## Options Considered

### Option A — Escritura directa cuando el modelo decide
- **Summary:** Confianza en el prompt.
- **Pros:** una conversación menos.
- **Cons:** agenda sin confirmación real; imposibleauditar consentimiento.

### Option B — Confirmación en el mismo turno
- **Summary:** El modelo vuelve a preguntar en el mismo turno y escribe si el
  asistente lo acepta.
- **Pros:** sin jornada adicional.
- **Cons:** la "confirmación" proviene de la misma respuesta: es teatro, no
  consentimiento verificable.

### Option C — Propuesta + token de confirmación expirable (elegido)
- **Summary:** herramienta1 `propose_appointment` crea `AppointmentDraft` con
  token TTL 12 h; si el siguiente mensaje del cliente confirma día/hora/servicio
  el worker consume el token y escribe en Calendar con `iCalUID` deterministico.
- **Pros:** consentimiento verificable y auditado; el token amarra el draft a la
  conversación, evita reuso y caduca; revalida el evento antes de modificar o
  cancelar.
- **Cons:** un turno extra; el cliente debe responder sí.

## Decision

Ningún `Appointment` existe sin `AppointmentDraft` confirmado con un token
vigente: el lado de escritura de Calendar queda tras un segundo mensaje del
cliente tras la propuesta, la cita guardan `googleEventId` + `iCalUID`
determinístico derivado del id de la cita para que los reintentos no dupliquen
eventos, y el horizonte/margen/antelación se validan en el momento de la escritura.

## Rationale

Escribe en Calendar es irreversible en la perspective del cliente; el
consentimiento explícito posterior es la única base defendible y el token lo
hace verificable, no persuasivo.

## Consequences

- **Positive:** centimentimiento de que no se inventa agenda; idempotencia en
  reintentos; historia de propuestas descartadas.
- **Negative / trade-offs:** flow con un turno extra; si el cliente no confirma
  el apellido 12 h, se marca como también operativo con estado `expirado`.
- **Risks:** el cliente cambia de tema y el token expira — mitigación estado en
  Actividad y el asistente lo sabe en el próximo turno.

## Related Decisions

- [0002](0002-postgresql-as-queue-and-bus.md) — el consumo del token se hace en worker, no en `web`.
- [0006](0006-data-classification-and-retention.md) — el borrado de contacto cancela eventos Calendar asociados.
