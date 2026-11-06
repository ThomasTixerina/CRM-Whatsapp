# 0005 — Integraciones 4C: outbox de eventos y Gmail

**Date:** 2026-11-06
**Status:** Accepted (ADR-0015)
**Author:** Architect Agent
**Related ADRs:** [0005](../decisions/0005-versioned-encryption.md) · [0006](../decisions/0006-data-classification-and-retention.md) · [0011](../decisions/0011-identity-memberships-and-approval.md) · [0014](../decisions/0014-agenda-contacts-arco.md)

## Problem Statement

La pantalla `/integraciones` solo tiene Google Calendar; Gmail sigue como
tarjeta deshabilitada. La clínica quiere confirmar, cancelar y reprogramar citas
por correo, pero hoy no hay forma de hacerlo ni de saber si un correo falló.

Enviar el correo directamente desde la acción de dominio perdería el aviso si el
worker se cae o Gmail responde con error, y no dejaría rastro para el equipo.
Slack y los webhooks propios se evaluaron y se descartaron: no hay un consumidor
real, la bandeja ya avisa al equipo y n8n era solo un ejemplo. Sheets y Stripe
quedan para después.

## Proposed Solution

Un outbox mínimo en PostgreSQL y una integración de Gmail. Se reutiliza el
patrón de cola existente (`FOR UPDATE SKIP LOCKED`, ADR-0002) y el cifrado
versionado de secretos (ADR-0005).

```mermaid
flowchart LR
    subgraph DOM["Dominio"]
        A["Cita confirmada"]
        B["Cita cancelada"]
        C["Cita reprogramada"]
    end

    A --> E["enqueueAppointmentEvent()<br/>evento + entrega"]
    B --> E
    C --> E
    E --> DB[("PostgreSQL<br/>IntegrationEvent<br/>IntegrationDelivery")]
    DB --> W["Worker<br/>claim + reintentos"]
    W --> G["Gmail API<br/>users.messages.send"]
    G --> P["Paciente"]
    W --> L["Registro de entregas<br/>en /integraciones"]
```

### 1. Outbox mínimo

Dos entidades, sin endpoints HTTP configurables:

| Entidad | Para qué |
|---|---|
| `IntegrationEvent` | Hecho de dominio con `type`, `payload`, `dedupeKey` y `occurredAt`. |
| `IntegrationDelivery` | Un intento por evento y canal. Guarda estado, intentos, código HTTP, error y fecha de entrega. |

`enqueueAppointmentEvent({ businessId, appointmentId, type, dedupeKey,
previousStartAt? })`:

1. Carga la cita y comprueba que Gmail esté activo, que el tipo de evento esté
   suscrito, que el contacto tenga correo, no tenga `doNotContact` y que la
   conversación no sea `isTest`. Si algo falla, no crea nada.
2. Crea el evento con `@@unique([businessId, dedupeKey])`. Un reintento de la
   misma acción devuelve el evento existente.
3. Crea una entrega `channel = GMAIL`, `destinationKey = "gmail"`.

El worker reclama hasta 10 entregas vencidas con `FOR UPDATE SKIP LOCKED` y las
procesa. El evento pasa a `DELIVERED`, `FAILED` o `PARTIAL` según sus entregas.

**Reintentos:** 1 min, 5 min y 30 min; máximo 3 reintentos (4 intentos en
total). Un `403` de Gmail
(scope faltante) y un `4xx` de datos no se reintentan: quedan `FAILED` con un
mensaje accionable. `429`, `5xx`, timeout y error de red se reintentan. Al
agotar intentos se registra `Activity INTEGRATION_FAILED` una sola vez.

**Retención:** eventos y entregas terminales se purgan a los 30 días (ADR-0006).

**Catálogo de eventos:**

| Evento | Cuándo | Destino |
|---|---|---|
| `appointment.confirmed` | Se confirma una cita | Correo de confirmación |
| `appointment.cancelled` | Se cancela desde la agenda | Correo de cancelación |
| `appointment.rescheduled` | Se reprograma desde la agenda | Correo con la nueva fecha |

No se emiten eventos para conversaciones `isTest`, contactos sin correo ni
contactos con `doNotContact = true`.

```mermaid
sequenceDiagram
    autonumber
    participant D as Dominio
    participant DB as PostgreSQL
    participant W as Worker
    participant G as Gmail

    D->>DB: enqueueAppointmentEvent (evento + entrega)
    W->>DB: claimDueDeliveries (SKIP LOCKED)
    W->>DB: lee contacto, negocio y cuenta Google
    alt sin correo o doNotContact
        W->>DB: entrega SKIPPED
    else con correo
        W->>G: POST messages/send (MIME raw)
        alt 2xx
            G-->>W: id del mensaje
            W->>DB: entrega DELIVERED + Activity EMAIL_SENT
        else 5xx / 429 / red
            G-->>W: error
            W->>DB: PENDING con backoff
        else 403 / 4xx
            G-->>W: error
            W->>DB: FAILED + Activity EMAIL_FAILED
        end
    end
```

### 2. Gmail

**Scope incremental.** Se añade
`https://www.googleapis.com/auth/gmail.send` al cliente OAuth de integración.
La conexión usa `include_granted_scopes=true`: si la cuenta ya tenía Calendar,
solo se pide Gmail. La tarjeta muestra “Reconectar para habilitar Gmail” cuando
el scope no está concedido, y el botón de conexión lleva
`/api/integrations/google/connect?feature=gmail`.

**Configuración por negocio** (columnas nuevas en `Business`):

- `gmailEnabled` (`false` por defecto).
- `gmailFromName` (si está vacío, se usa el nombre del negocio).
- `gmailEvents` (lista de eventos suscritos; por defecto vacía hasta que el
  negocio active el envío).

**Envío.** Solo se envía a `contact.email` si existe, el contacto no está en
`doNotContact` y la conversación no es `isTest`. El remitente es la cuenta de
Google conectada; el nombre visible es `gmailFromName || business.name`.

El correo es texto plano + HTML simple con servicio, fecha, hora, dirección del
negocio y un cierre para responder por WhatsApp. Sin adjuntos ni ICS en v1.
Se construye un MIME `text/plain; charset=UTF-8` con codificación base64 y se
envía a `POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send` con
`{ raw: base64url(mime) }`.

**Errores.** Un `403` por scope faltante no se reintenta y muestra el mensaje de
reconexión. Un `429` respeta `Retry-After` hasta 1 h. El cuerpo del correo no se
guarda en la base ni en los logs; solo el asunto, el destinatario y el estado.

**Actividad.** `Activity EMAIL_SENT` al entregar y `EMAIL_FAILED` al fallar
definitivamente. El registro de entregas de `/integraciones` muestra los últimos
10 intentos con estado, intentos, fecha y error truncado.

**Prueba.** Botón “Enviar correo de prueba” en la tarjeta: pide un destinatario,
envía un mensaje simple y muestra el resultado. No crea `IntegrationEvent`.

### 3. UI y permisos

- `/integraciones` sustituye la tarjeta “Gmail” deshabilitada por una tarjeta
  real con estado, formulario de configuración, botón de prueba y últimos
  envíos.
- Las tarjetas de Slack y Webhooks se eliminan. Sheets y Stripe quedan como
  “Próximamente”.
- `config:view` lee; `integrations:write` (`ADMIN`/`OWNER`) guarda, conecta y
  prueba. No se añaden capacidades.
- Los tokens siguen cifrados y nunca se devuelven al navegador. Las columnas de
  configuración no son secretos.

### 4. Modelo de datos

```mermaid
erDiagram
    BUSINESS ||--o{ INTEGRATION_EVENT : "emite"
    BUSINESS ||--o{ INTEGRATION_DELIVERY : "audita"
    INTEGRATION_EVENT ||--o{ INTEGRATION_DELIVERY : "entrega"

    INTEGRATION_EVENT {
        string id PK
        string businessId FK
        string type
        string dedupeKey
        json payload
        string status
        timestamp occurredAt
    }
    INTEGRATION_DELIVERY {
        string id PK
        string eventId FK
        string businessId FK
        string destinationKey
        string channel
        string status
        int attempts
        int responseStatus
        text lastError
        timestamp availableAt
        timestamp deliveredAt
    }
```

Cambios concretos:

- Enums `IntegrationChannel` (`GMAIL`, `SHEETS`),
  `IntegrationEventStatus` (`PENDING`, `PROCESSING`, `DELIVERED`, `PARTIAL`,
  `FAILED`, `SKIPPED`) e `IntegrationDeliveryStatus` (`PENDING`, `PROCESSING`,
  `DELIVERED`, `FAILED`, `SKIPPED`).
- `IntegrationEvent` con `@@unique([businessId, dedupeKey])` e índices por
  `(businessId, occurredAt)` y `(status, occurredAt)`.
- `IntegrationDelivery` con `@@unique([eventId, destinationKey])` e índices por
  `(status, availableAt)` y `(businessId, createdAt)`.
- `Business.gmailEnabled`, `Business.gmailFromName`, `Business.gmailEvents`.
- `ActivityKind.EMAIL_SENT` y `ActivityKind.EMAIL_FAILED`.

## Decision

Aceptada el 2026-11-06 como [ADR-0015](../decisions/0015-integration-outbox-gmail.md).
Decisiones cerradas con el usuario:

- **Gmail es la primera integración.** Es la de menor riesgo y valor directo
  para el paciente.
- **Slack y webhooks propios quedan fuera.** No hay consumidor real; la bandeja
  y el panel ya cubren el aviso interno.
- **Sheets y Stripe quedan para después.** Reutilizarán el outbox cuando se
  implementen.
- **Sin anticipo ni cobros en esta fase.**

## Alternatives Considered

### Alternative A — Enviar el correo directamente desde la acción de dominio
- **Pros:** menos código y menos tablas.
- **Cons:** si Gmail falla o el worker se cae, el correo se pierde sin rastro;
  no hay reintento ni registro para el equipo. Descartada.

### Alternative B — Usar `SchedulerTask` con un tipo `SEND_EMAIL`
- **Pros:** reutiliza la cola y el runner existentes.
- **Cons:** mezcla recordatorios de WhatsApp con entregas de correo, y el
  registro de entregas de integraciones quedaría repartido. El outbox mantiene
  el dominio y la entrega separados. Descartada.

### Alternative C — Delegar Gmail a n8n
- **Pros:** cero código de correo en Atiende.
- **Cons:** obliga a la clínica a operar n8n y a mantener un flujo externo; el
  panel no puede mostrar el estado del envío. Descartada.

### Alternative D — Slack y webhooks propios en la misma fase
- **Pros:** aviso interno inmediato y conexión con cualquier sistema.
- **Cons:** no hay un consumidor real hoy; la bandeja ya avisa al equipo.
  Añadirlos habría creado complejidad sin uso. Descartados hasta que exista una
  necesidad concreta.

### Alternative E — Un solo consentimiento de Google con todos los scopes
- **Pros:** menos flujos y menos estados de “reconectar”.
- **Cons:** pedir Gmail a quien solo quiere Calendar viola el mínimo privilegio.
  Se elige consentimiento incremental.

## Impact Assessment

| Área | Impacto | Notes |
|---|---|---|
| Database | Migración requerida | 2 tablas, 3 enums, 3 columnas en `Business`, 2 `ActivityKind`. |
| API contract | Aditivo | `GET /api/integrations/google/connect?feature=gmail`; server actions de configuración y prueba. |
| Frontend | Nueva tarjeta y formulario | `/integraciones` con estado, configuración, prueba y últimos envíos. |
| Tests | Nuevos unitarios | MIME, envío, scope faltante, reintentos, opt-out, dedupe y plantillas. |
| External API | Nueva llamada | Gmail API `messages.send`; reutiliza el token de Google. |
| Infrastructure | Ninguna nueva | PostgreSQL y worker actuales; no hay Redis ni cron externo. |
| Observability | Nuevos campos y vista | `integrationEventId`, `integrationDeliveryId`, `attempt`, `responseStatus`; últimos envíos en la tarjeta. |
| Security / Compliance | Nueva superficie | Scope mínimo `gmail.send`; PII del paciente hacia Gmail; tokens cifrados; cuerpo del correo no se persiste. |

## Open Questions

None. El contenido exacto de la plantilla se ajusta durante la implementación
sin cambiar el diseño.

## Acceptance Criteria

- [ ] La tarjeta de Gmail distingue cuatro estados: Google sin configurar, sin
      cuenta conectada, cuenta sin `gmail.send` y Gmail listo.
- [ ] Conectar Gmail pide `calendar.events`, `calendar.freebusy` y `gmail.send`
      con `include_granted_scopes=true`; una cuenta que ya tenía Calendar no
      pierde sus scopes.
- [ ] Activar Gmail y marcar “confirmación” hace que una cita confirmada con
      correo genere **un** `IntegrationEvent` y **una** entrega.
- [ ] Una cita sin correo, con `doNotContact = true` o de una conversación
      `isTest` no crea evento ni entrega.
- [ ] Cancelar y reprogramar envían el correo correspondiente si esos eventos
      están marcados.
- [ ] Un `403` de Gmail queda `FAILED` sin reintento y muestra el mensaje de
      reconexión; un `5xx` o `429` se reintenta hasta 3 veces con backoff.
- [ ] El registro de últimos envíos muestra estado, intentos, fecha y error
      truncado; el cuerpo del correo no aparece en la base ni en los logs.
- [ ] `Activity EMAIL_SENT` se registra al entregar y `EMAIL_FAILED` al fallar
      definitivamente.
- [ ] El botón “Enviar correo de prueba” envía un mensaje y muestra el
      resultado sin crear un `IntegrationEvent`.
- [ ] `npm run typecheck`, `npm run lint` y `npm test` pasan; las pruebas nuevas
      cubren MIME, envío, scope faltante, reintentos, opt-out y dedupe.

## Out of Scope

- Slack y webhooks propios.
- Google Sheets y Stripe (fases posteriores).
- Adjuntos, ICS o plantillas editables por el negocio.
- Lectura o parsing de correo entrante.
- Reintento manual desde la UI; v1 reintenta automáticamente y muestra el
  estado.

## Implementation Order

1. Migración y outbox (`IntegrationEvent`, `IntegrationDelivery`, worker).
2. Gmail (`oauth` incremental, `gmail.ts`, plantillas, envío).
3. Call sites de citas y `Activity`.
4. Tarjeta de `/integraciones`, server actions y prueba manual.
5. Pruebas y gates.

## Infrastructure Addendum

### Resources

No se crean recursos de nube. Se reutilizan PostgreSQL, el worker y el túnel
actual. El recurso externo es la cuenta de Gmail del negocio.

### Cost Estimate

Gmail API está incluida en la cuenta de Google; aplican las cuotas de envío de
Google Workspace. Infraestructura sin cambio (< $15/mes del VPS actual).

### Failure Modes & Blast Radius

- Gmail caído o con cuota: la entrega se reintenta; la cita y el mensaje de
  WhatsApp no se bloquean. El panel muestra el fallo tras agotar intentos.
- Worker caído: las entregas se acumulan en PostgreSQL; al volver, se procesan.
  El heartbeat y la alerta de salud ya cubren el aviso (ADR-0007).
- Token vencido o revocado: la entrega falla con un mensaje de reconexión; no
  se reintenta en bucle.
- Scope faltante: no se envía nada hasta que el administrador reconecte.

### Identity & Access

- Sin IAM nuevo. `integrations:write` para `ADMIN`/`OWNER`; `config:view` para
  lectura.
- Gmail usa la cuenta de Google del negocio; no hay una cuenta de plataforma
  compartida.

### State & Locking

- No hay estado de infraestructura. Las entregas viven en PostgreSQL y el
  worker usa `FOR UPDATE SKIP LOCKED`.

### Rollback Plan

- Apagar Gmail en `/integraciones` detiene nuevas entregas sin borrar el
  historial.
- Revertir el código deja las tablas nuevas sin uso; la migración es aditiva.
- Los correos ya enviados viven en la cuenta de Gmail del negocio; no se borran
  al revertir la app.
