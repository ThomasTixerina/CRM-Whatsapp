# 0004 — Agenda, contactos y derechos ARCO

**Date:** 2026-11-05
**Status:** Accepted
**Author:** Architect Agent
**Related ADRs:** [0004](../decisions/0004-two-step-appointments.md) · [0006](../decisions/0006-data-classification-and-retention.md) · [0009](../decisions/0009-calendar-read-blocking-write-best-effort.md) · [0011](../decisions/0011-identity-memberships-and-approval.md) · [0012](../decisions/0012-inbox-and-human-handoff.md) · [0014](../decisions/0014-agenda-contacts-arco.md)

## Problem Statement

El asistente ya agenda citas de dos pasos y la bandeja ya permite atender
conversaciones, pero el negocio no tiene dónde ver ni operar lo que el asistente
crea. `Appointment` solo existe en la base: no hay pantalla de agenda, no se
puede cancelar ni reprogramar una cita desde el panel, y el enlace a la
conversación que la originó no está expuesto.

Los contactos tienen el mismo hueco y además un riesgo de aislamiento:
`Contact` no tiene `businessId` y su teléfono es único globalmente. En una
instalación con más de un negocio, dos negocios comparten el mismo contacto y el
borrado de uno elimina datos del otro. Tampoco hay pantalla para rectificar
datos, exportarlos o marcar “no contactar”, y el borrado (`deleteContact`)
existe en código pero no se puede ejecutar desde el panel. Eso deja los derechos
ARCO (acceso, rectificación, cancelación y oposición) fuera del producto
vendible.

## Proposed Solution

Tres superficies nuevas, un módulo de dominio por superficie y un cambio de
esquema para aislar contactos por negocio.

### 1. Agenda operativa

- `/agenda` muestra el día seleccionado con navegación anterior/hoy/siguiente,
  búsqueda por paciente y filtro `Todas` / `Reservadas` / `Canceladas`.
- Cada cita muestra hora, paciente, servicio, estado, canal de origen y un
  acceso directo a la conversación. Las citas de `Conversation.isTest` se
  excluyen siempre.
- El detalle permite:
  - **Cancelar** con motivo. La cancelación actualiza `Appointment.status`,
    `cancelledAt` y `cancelReason`, cancela las tareas `SEND_REMINDER`
    pendientes, cancela el evento de Calendar (best-effort, respeta modo
    seguro) y deja `Activity`.
  - **Reprogramar** con fecha y hora. Se valida contra horario del negocio,
    antelación mínima, margen, citas locales y FreeBusy de Google; se actualiza
    la cita, se mueve el recordatorio y se actualiza el evento de Calendar
    (o se crea si aún no existía).
- Un resumen de “citas de hoy” en Resumen enlaza a la agenda.

Flujo de cancelación:

```mermaid
sequenceDiagram
    participant U as Usuario del panel
    participant UI as /agenda
    participant A as agenda.ts
    participant DB as PostgreSQL
    participant G as Google Calendar

    U->>UI: Cancelar cita + motivo
    UI->>A: cancelAppointment({ businessId, appointmentId, userId, reason })
    A->>DB: Appointment.status = CANCELLED, cancelledAt, cancelReason
    A->>DB: SchedulerTask SEND_REMINDER → SKIPPED (motivo)
    A->>G: cancelAppointmentEvent (best-effort)
    A->>DB: Activity APPOINTMENT_CANCELLED
    A-->>UI: ok
    UI->>UI: refresca la agenda
```

### 2. Contactos con aislamiento por negocio

- `Contact` gana `businessId` obligatorio y su unicidad pasa de `phone` global a
  `(businessId, phone)`. La migración hace backfill desde la primera
  conversación, propuesta o cita del contacto; si no hay ninguna, desde el
  negocio más antiguo. Si aun así queda un contacto sin negocio, la migración
  se detiene con un error explícito para resolverlo a mano; no borra datos.
- La ingesta de WhatsApp hace `upsert` por `(businessId, phone)`.
- `/contactos` lista y busca contactos del negocio, con contadores y acceso al
  detalle.
- El detalle permite:
  - **Rectificar** nombre, correo y nota. El teléfono es la identidad del canal
    y queda de solo lectura; cambiarlo exige un flujo de fusión que no entra en
    esta fase.
  - **Oposición**: `doNotContact` bloquea recordatorios y envíos de prueba;
    las tareas `SEND_REMINDER` pendientes se cancelan. El asistente sigue
    respondiendo a mensajes entrantes del cliente (comunicación solicitada).
  - **Exportar** los datos del contacto en JSON (acceso/portabilidad).
  - **Eliminar** el contacto con confirmación; solo `ADMIN`/`OWNER`, con el
    mismo alcance y auditoría que ya tiene `deleteContact`.

### 3. Derechos ARCO

| Derecho | Superficie | Implementación |
|---|---|---|
| Acceso / portabilidad | Detalle de contacto | `GET /api/contactos/[id]/export` autenticado, limitado al negocio y con límite de descargas por usuario; JSON con contacto, conversaciones, mensajes, citas y actividad. |
| Rectificación | Detalle de contacto | Formulario de nombre, correo y nota; `Activity CONTACT_UPDATED`. |
| Cancelación | Detalle de contacto | Borrado con alcance de negocio, cancelación de Calendar y `Activity CONTACT_DELETED`. |
| Oposición | Detalle de contacto | `doNotContact` + cancelación de recordatorios; `Activity CONTACT_OPTED_OUT` / `CONTACT_OPTED_IN`. |

El export y el borrado comprueban siempre `businessId` de la sesión: nunca se
puede operar sobre un contacto de otro negocio aunque se conozca el id.

### 4. Permisos

Se añaden dos capacidades a la matriz existente:

- `contacts:write` para `AGENT`, `ADMIN`, `OWNER`: rectificar y cambiar la
  oposición.
- `contacts:export` para `ADMIN`, `OWNER`: descargar datos personales.

`contacts:delete` sigue siendo solo `ADMIN`/`OWNER` y `appointments:write` sigue
cubriendo cancelar y reprogramar. `VIEWER` solo lee agenda y contactos.

### 5. Modelo de datos

```mermaid
erDiagram
    BUSINESS ||--o{ CONTACT : "atiende"
    CONTACT ||--o{ CONVERSATION : "conversa"
    CONTACT ||--o{ APPOINTMENT : "reserva"
    CONTACT {
        string id PK
        string businessId FK
        string name
        string phone
        string email
        text note
        boolean doNotContact
        timestamp optedOutAt
    }
    APPOINTMENT {
        string id PK
        string businessId FK
        string contactId FK
        string serviceId FK
        timestamp startAt
        timestamp endAt
        string status
        timestamp cancelledAt
        string cancelReason
    }
```

Cambios concretos:

- `Contact.businessId` + relación + `@@unique([businessId, phone])` +
  `@@index([businessId, name])`.
- `Contact.doNotContact` (`false` por defecto) y `Contact.optedOutAt`.
- `Appointment.cancelledAt` y `Appointment.cancelReason`.
- Índices `Appointment(businessId, status, startAt)` y
  `Appointment(contactId, startAt)`.
- Nuevos `ActivityKind`: `APPOINTMENT_CANCELLED`, `APPOINTMENT_RESCHEDULED`,
  `CONTACT_UPDATED`, `CONTACT_EXPORTED`, `CONTACT_OPTED_OUT`,
  `CONTACT_OPTED_IN`.

## Alternatives Considered

### Alternative A — Dejar `Contact` global y filtrar por conversaciones
- **Pros:** cero migración.
- **Cons:** el teléfono sigue siendo único entre negocios, el borrado cruza
  datos y el export no puede garantizar alcance. Inaceptable para multi-negocio.

### Alternative B — Pantalla de agenda de solo lectura
- **Pros:** menos código y menos riesgo.
- **Cons:** el negocio no puede cancelar una cita que el paciente canceló por
  teléfono ni moverla; el asistente queda como única vía y no hay control
  operativo. No cierra el hueco vendible.

### Alternative C — Resolver ARCO por SQL manual
- **Pros:** cero UI.
- **Cons:** el cliente no puede ejercer derechos sin la agencia; no hay
  auditoría ni confirmación. Contradice el criterio 17 y el ADR-0006.

### Alternative D — Cancelar y volver a crear en vez de reprogramar
- **Pros:** no hay que actualizar el evento de Calendar; se reutiliza el flujo
  de dos pasos.
- **Cons:** pierde el vínculo con la conversación y duplica citas en el
  historial; el recordatorio y el evento viejo requieren la misma limpieza.
  Se prefiere actualizar la cita existente.

## Impact Assessment

| Area | Impact | Notes |
|---|---|---|
| Database | Migración con backfill | `Contact.businessId`, unicidad compuesta, campos ARCO y de cancelación. |
| API contract | Nueva ruta | `GET /api/contactos/[id]/export` (JSON, autenticada). |
| Frontend | Dos páginas nuevas + Resumen | `/agenda`, `/contactos`, enlaces en la navegación. |
| Tests | Nuevas pruebas de dominio | Agenda (cancelar/reprogramar), contactos (aislamiento, ARCO), permisos. |
| External API | Calendar | Cancelar y mover eventos; sigue siendo best-effort y respeta modo seguro. |
| Infrastructure | Ninguno | Sin recursos nuevos. |
| Observability | Nuevos `ActivityKind` | Cancelación, reprogramación, rectificación, export, oposición. |
| Security / Compliance | Nuevo export de PII | Ruta autenticada, alcance por negocio, `contacts:export`, auditoría. |

## Open Questions

1. ¿La agenda debe iniciar en vista día o semana? Se implementa día con salto a
   “hoy” y búsqueda; la semana queda como mejora.
2. ¿El teléfono debe poder editarse? Se deja de solo lectura en v1; editarlo
   exige fusionar identidades y no es parte de ARCO.
3. ¿La oposición debe bloquear también respuestas del asistente a mensajes
   entrantes? Se interpreta como no contacto proactivo: recordatorios y pruebas
   se bloquean; la atención solicitada por el cliente continúa.

## Acceptance Criteria

- `/agenda` lista las citas del negocio para el día seleccionado, con búsqueda y
  filtro por estado, y excluye las conversaciones `isTest`.
- Cancelar una cita cambia su estado a `CANCELLED`, guarda `cancelledAt` y
  `cancelReason`, cancela el recordatorio pendiente, intenta cancelar el evento
  de Calendar sin bloquear si falla, y registra `Activity`.
- Reprogramar valida horario, antelación, margen, solapes locales y FreeBusy;
  actualiza la cita, mueve el recordatorio y actualiza/crea el evento de
  Calendar. Una fecha inválida devuelve un error legible y no cambia nada.
- `/contactos` lista solo contactos del negocio de la sesión; la búsqueda por
  nombre o teléfono no devuelve contactos de otro negocio.
- Editar nombre, correo o nota persiste el cambio y registra
  `Activity CONTACT_UPDATED`.
- Activar “no contactar” impide que `deliverReminder` envíe el recordatorio y
  cancela las tareas pendientes; desactivarlo vuelve a permitir recordatorios
  futuros.
- `GET /api/contactos/[id]/export` devuelve JSON con contacto, conversaciones,
  mensajes, citas y actividad; un id de otro negocio responde 404.
- Eliminar un contacto borra solo sus datos en el negocio de la sesión, cancela
  sus eventos de Calendar y registra `CONTACT_DELETED`.
- `VIEWER` no puede editar, exportar ni borrar; `AGENT` puede editar y cambiar
  oposición; solo `ADMIN`/`OWNER` exportan y borran.
- La migración hace backfill de todos los contactos existentes y aplica sin
  pérdida de datos.
- Typecheck, lint y la suite completa pasan; la agenda y los contactos se
  verifican en navegador con datos reales del negocio.
