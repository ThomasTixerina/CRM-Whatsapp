# 0009 — Calendar: lectura bloqueante, escritura best-effort idempotente

**Date:** 2026-10-31
**Status:** Accepted
**Deciders:** Dr. Tomás Tijerina, Architect Agent
**Proposal:** [0001 — Atiende](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

La Fase 3 conecta Google Calendar de verdad. Dos operaciones tienen riesgos
distintos: consultar disponibilidad (FreeBusy) y escribir eventos (crear o
cancelar). Una caída de Google no debe perder una cita ya confirmada por el
cliente, pero ofertar un hueco ocupado sí produce un doble agendamiento visible.

## Options Considered

### Option A — Todo bloqueante
- **Summary:** si Google falla, ni se oferta ni se confirma.
- **Pros:** consistencia fuerte con Calendar.
- **Cons:** una caída de Google tumba el negocio local; el cliente no puede
  agendar aunque la cita sea válida.

### Option B — Todo best-effort
- **Summary:** se oferta y confirma localmente; Calendar se sincroniza después.
- **Pros:** el negocio nunca se detiene.
- **Cons:** se pueden ofertar huecos que en Calendar están ocupados.

### Option C — Lectura bloqueante, escritura best-effort (elegido)
- **Summary:** FreeBusy debe responder para ofertar un hueco; la creación y
  cancelación de eventos se intentan en línea pero no bloquean la cita local.
- **Pros:** evita dobles reservas por huecos externos; una caída de escritura no
  pierde la cita confirmada; los reintentos de confirmación re-sincronizan.
- **Cons:** si Google falla al crear y nadie reintenta la confirmación, el evento
  puede quedar solo en atiende hasta la siguiente operación.

## Decision

- `propose_appointment` consulta FreeBusy cuando hay cuenta Google conectada. Si
  la consulta falla, no se oferta el hueco y se pide reintentar.
- `confirmAppointment` crea la cita local primero y luego llama a
  `syncAppointmentToCalendar`, que es idempotente por `iCalUID` y por
  `googleEventId`. Un fallo de Calendar se registra en el log, no revierte la
  cita; un reintento de confirmación vuelve a sincronizar.
- El borrado de contacto cancela los eventos antes de borrar; los fallos se
  cuentan en `Activity` y no impiden el borrado local (ADR-0006).
- En modo seguro no se escribe en Calendar; FreeBusy (lectura) sí se consulta.

## Rationale

El coste de un doble agendamiento lo paga el cliente; el coste de un evento
faltante se corrige reintentando. Por eso la lectura es estricta y la escritura
tolerante, con idempotencia como red de seguridad.

## Consequences

- **Positive:** el negocio sigue operando si Calendar falla al escribir; no se
  duplican eventos; el borrado no se bloquea por Google.
- **Negative / trade-offs:** no hay outbox persistente todavía; la recuperación
  depende de un reintento de confirmación o de una reconciliación futura.
- **Risks:** eventos locales sin evento remoto. Mitigación actual: log + revisión
  manual del panel. Si aparece en producción, se añade una tarea de
  reconciliación al scheduler.

## Related Decisions

- [0004](0004-two-step-appointments.md) — `iCalUID` determinístico y confirmación
  con token.
- [0005](0005-versioned-encryption.md) — tokens cifrados que usa este módulo.
- [0006](0006-data-classification-and-retention.md) — cancelación en el borrado
  de contacto.
