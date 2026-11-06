# 0015 — Outbox de integraciones y Gmail

**Date:** 2026-11-06
**Status:** Accepted
**Deciders:** Usuario (aceptación de propuesta 0005), implementación en sesión build
**Proposal:** [0005-integraciones-4c.md](../proposals/0005-integraciones-4c.md)

## Context

`/integraciones` solo tenía Google Calendar; Gmail seguía deshabilitado. La
clínica quiere confirmar, cancelar y reprogramar citas por correo, pero enviar
desde la acción de dominio perdería el aviso si Gmail falla o el worker se cae,
y no dejaría un registro visible para el equipo.

Slack y los webhooks propios se evaluaron y se descartaron: no hay un consumidor
real, la bandeja ya avisa al equipo y n8n era solo un ejemplo de consumidor. La
primera integración que se implementa es Gmail; Sheets y Stripe quedan para
después.

## Options Considered

### Option A — Enviar el correo directamente desde la acción de dominio
- **Pros:** menos código y menos tablas.
- **Cons:** si Gmail falla o el worker se cae, el correo se pierde sin rastro;
  no hay reintento ni registro para el equipo.

### Option B — Usar `SchedulerTask` con un tipo `SEND_EMAIL`
- **Pros:** reutiliza la cola y el runner existentes.
- **Cons:** mezcla recordatorios de WhatsApp con entregas de correo y reparte el
  registro de integraciones en dos superficies.

### Option C — Delegar Gmail a n8n
- **Pros:** cero código de correo en Atiende.
- **Cons:** obliga a la clínica a operar n8n y a mantener un flujo externo; el
  panel no puede mostrar el estado del envío.

### Option D — Outbox mínimo en PostgreSQL y Gmail nativo (elegida)
- **Pros:** una sola base de eventos y entregas, reintentos y auditoría;
  reutiliza la cola existente; el panel muestra el estado del correo; no añade
  infraestructura.
- **Cons:** hay que modelar dos entidades nuevas y un worker de entregas; la
  entrega es *at-least-once*.

### Option E — Incluir Slack y webhooks en la misma fase
- **Pros:** aviso interno inmediato y conexión con cualquier sistema.
- **Cons:** no hay un consumidor real hoy; la bandeja ya cubre el aviso interno.
  Se descarta para no construir complejidad sin uso.

## Decision

> Se implementa un outbox mínimo (`IntegrationEvent` + `IntegrationDelivery`) y
> la integración de Gmail para correos de cita. Slack y los webhooks propios
> quedan fuera de alcance; Sheets y Stripe se difieren y reutilizarán el outbox.

Reglas concretas:

- **Outbox:** `enqueueAppointmentEvent` crea el evento y una entrega por canal
  solo si Gmail está activo, el tipo de evento está suscrito y el contacto es
  elegible. `dedupeKey` determinística por negocio evita duplicados.
- **Worker:** reclama entregas con `FOR UPDATE SKIP LOCKED`, reintenta 1 min,
  5 min y 30 min (máximo 3 reintentos). `2xx` entrega; `403` por scope y `4xx` de
  datos fallan sin reintento; `429`, `5xx`, timeout y red reintentan. `429`
  respeta `Retry-After` hasta 1 h.
- **Gmail:** scope incremental `gmail.send` con `include_granted_scopes=true`;
  el correo sale de la cuenta conectada con `gmailFromName || business.name`.
  Solo se envía a contactos con correo, sin `doNotContact` y fuera de
  conversaciones `isTest`.
- **Contenido:** texto plano + HTML simple con servicio, fecha, hora y dirección;
  sin adjuntos ni ICS. El cuerpo no se persiste ni se registra en logs.
- **Actividad:** `EMAIL_SENT` al entregar y `EMAIL_FAILED` al fallar
  definitivamente; `INTEGRATION_FAILED` al agotar reintentos.
- **Retención:** eventos y entregas terminales se purgan a los 30 días
  (ADR-0006). Los tokens siguen cifrados y nunca se devuelven al navegador.
- **Permisos:** `integrations:write` para `ADMIN`/`OWNER`; `config:view` para
  lectura. No se crean capacidades nuevas.
- **Fuera de alcance:** Slack, webhooks propios, Sheets, Stripe, adjuntos,
  ICS, plantillas editables y correo entrante.

## Rationale

El outbox convierte el envío de correo en un registro durable antes de intentar
la entrega, que es la única forma de no perder la confirmación cuando el worker
se cae. PostgreSQL ya es la cola y el bus del sistema (ADR-0002), así que añadir
Redis sería complejidad sin beneficio para este volumen. Gmail es la integración
de menor riesgo y valor directo para el paciente: no requiere una cuenta nueva
—se reutiliza el cliente OAuth de Google— y se prueba con la cuenta que ya está
conectada. Slack y los webhooks se descartan porque no hay un consumidor real
hoy; incluirlos habría sido construir por checklist.

## Consequences

- **Positive:** las confirmaciones por correo quedan con reintento y auditoría;
  el panel muestra el estado de cada envío; la base de outbox sirve para Sheets
  y Stripe después; no hay infraestructura nueva; el scope de Gmail es mínimo.
- **Negative / trade-offs:** la entrega es *at-least-once*, así que un correo
  puede repetirse si el worker cae justo después de enviar y antes de marcar
  `DELIVERED`; el outbox añade dos tablas y un bucle más al worker; el correo es
  plantilla fija, sin editor.
- **Risks:** la app de Google sigue en modo Testing, así que el refresh token
  caduca a los 7 días hasta publicarla; el envío fallará con un mensaje de
  reconexión. Un `403` persistente por scope obliga a reconectar. El correo
  contiene PII del paciente: se envía solo a contactos con consentimiento y sin
  `doNotContact`. La cuota de Gmail puede agotarse en un pico; el backoff y el
  registro de fallos lo hacen visible.

## Related Decisions

- [0002](0002-postgresql-as-queue-and-bus.md) — la cola y el bus siguen en
  PostgreSQL; el outbox usa el mismo patrón `SKIP LOCKED`.
- [0005](0005-versioned-encryption.md) — tokens de Google cifrados con el sobre
  `v1:`.
- [0006](0006-data-classification-and-retention.md) — retención de 30 días y
  minimización de PII en los payloads.
- [0007](0007-daily-backup-and-external-health-alert.md) — el heartbeat del
  worker sigue siendo la señal de salud del procesamiento.
- [0011](0011-identity-memberships-and-approval.md) — la cuenta de Google y la
  configuración de Gmail pertenecen al negocio de la sesión.
- [0014](0014-agenda-contacts-arco.md) — los eventos de cita nacen de la agenda
  y los contactos ya aislados por negocio.
