# 0002 — Bandeja de conversaciones y handoff humano

**Date:** 2026-11-04
**Status:** Accepted
**Author:** Architect Agent
**Related ADRs:** [0002](../decisions/0002-postgresql-as-queue-and-bus.md) · [0003](../decisions/0003-own-opaque-scrypt-sessions.md) · [0006](../decisions/0006-data-classification-and-retention.md) · [0011](../decisions/0011-identity-memberships-and-approval.md) · [0012](../decisions/0012-inbox-and-human-handoff.md)

## Problem Statement

Hoy `/conversaciones` es una pantalla vacía. El asistente ya puede marcar una
conversación como `HANDOFF` o `NEEDS_ATTENTION` (herramienta
`pasar_con_persona` y detección de urgencia), pero ninguna persona ve ese aviso,
no puede leer el historial completo ni responder como humana. El handoff existe
solo como un evento en `Activity`: si el asistente se calla, la conversación
muere. Sin bandeja no hay producto operativo para una clínica, aunque el motor
de IA funcione.

La fase 2 cierra ese hueco: una bandeja compartida por negocio, con historial,
filtros, control humano y devolución al asistente.

## Proposed Solution

### Alcance

- Reescribir `/conversaciones` como bandeja de dos columnas: lista filtrable a
  la izquierda, conversación seleccionada a la derecha.
- Distinguir visualmente los mensajes del cliente, del asistente y de una
  persona del equipo, con estado de entrega cuando aplica.
- Permitir **tomar control** (silencio del asistente), **responder como
  persona**, **devolver al asistente**, **cerrar** y **reabrir**.
- Refresco en vivo con el SSE que ya existe (`/api/realtime`), ahora
  autenticado y filtrado por negocio.
- Registrar cada acción en `Activity` y publicar eventos de tiempo real para que
  la bandeja reaccione sin recargar.

### Fuera de alcance (v1 de la fase 2)

- Asignación por cola, reparto automático o round-robin. `takenById` es una
  señal de “quién lo está atendiendo”, no una asignación rígida.
- Contador de no leídos por usuario. Los filtros son por estado y el historial
  marca el último mensaje; el conteo por persona se difiere.
- Selector de plantillas para escribir fuera de la ventana de 24 h. En ese caso
  la bandeja bloquea el texto libre con un mensaje claro; la plantilla se
  resuelve en Canales/fase posterior.
- Aviso a Slack o webhook externo. La fase 3 lo añade; aquí queda `Activity` +
  SSE + el estado visible en la bandeja.
- Lectura/respuesta desde el widget web. El mensaje humano se persiste y se ve
  en la bandeja; el widget solo ingesta en esta fase.

### Modelo de datos

Tres cambios acotados, todos aditivos:

| Entidad | Cambio | Motivo |
|---|---|---|
| `MessageRole` | Nuevo valor `HUMAN` | Distinguir una respuesta de persona sin confundirla con la IA. |
| `Message` | `authorUserId String?` + FK a `User` | Mostrar quién respondió y auditar. |
| `Conversation` | `takenById String?`, `takenAt DateTime?` + FK a `User` | Señal de control humano y bloqueo de “tomar” si otro ya lo tiene. |
| `ActivityKind` | `HUMAN_REPLY`, `CONVERSATION_TAKEN`, `CONVERSATION_RELEASED`, `CONVERSATION_CLOSED`, `CONVERSATION_REOPENED` | Trazabilidad legible de la operación. |

`HUMAN` se mapea a `assistant` en el historial que recibe el modelo
(`run-turn` ya trata todo lo que no es `USER` como `assistant`), así que el
contexto de la IA sigue siendo coherente si la conversación se devuelve.

```mermaid
erDiagram
    USER ||--o{ CONVERSATION : "toma control"
    USER ||--o{ MESSAGE : "responde"
    CONTACT ||--o{ CONVERSATION : "abre"
    CONVERSATION ||--o{ MESSAGE : "contiene"

    CONVERSATION {
        string id PK
        string businessId FK
        string contactId FK
        string status
        string takenById FK
        datetime takenAt
        datetime handoffAt
        string handoffReason
        datetime lastMessageAt
        datetime lastInboundAt
    }
    MESSAGE {
        string id PK
        string conversationId FK
        string role
        string authorUserId FK
        string content
        string deliveryStatus
        datetime createdAt
    }
```

### Flujo

```mermaid
sequenceDiagram
    participant C as Cliente
    participant W as Webhook / Widget
    participant DB as PostgreSQL
    participant Q as AgentJob
    participant AI as Worker + IA
    participant UI as Panel

    C->>W: mensaje entrante
    W->>DB: Message(USER) + lastInboundAt
    W->>Q: enqueueTurn
    Q->>AI: runTurn
    alt La IA decide pasar a persona
        AI->>DB: status = HANDOFF + Activity
        AI->>DB: RealtimeEvent
    end
    UI->>DB: SSE /api/realtime (sesión + negocio)
    DB-->>UI: evento (solo metadatos)
    UI->>UI: router.refresh()
    UI->>DB: tomar control / responder
    UI->>DB: Message(HUMAN) + status = HANDOFF
    UI->>Q: enqueueOutbound (solo WhatsApp)
```

### Estados

```mermaid
stateDiagram-v2
    [*] --> OPEN
    OPEN --> HANDOFF: la IA pasa a persona o un agente toma control
    OPEN --> NEEDS_ATTENTION: urgencia detectada
    HANDOFF --> OPEN: devolver al asistente
    NEEDS_ATTENTION --> OPEN: devolver al asistente
    OPEN --> CLOSED: cerrar
    HANDOFF --> CLOSED: cerrar
    NEEDS_ATTENTION --> CLOSED: cerrar
    CLOSED --> OPEN: reabrir
```

`runTurn` ya se niega a ejecutar si el estado no es `OPEN`; por eso tomar
control (pasar a `HANDOFF`) silencia al asistente sin lógica nueva en el motor.

### Módulos y contratos

| Archivo | Responsabilidad |
|---|---|
| `src/server/inbox.ts` | Dominio: listar, obtener, tomar, devolver, cerrar, reabrir, responder, validar ventana. |
| `src/server/actions/inbox.ts` | Server actions con `requireCapability("inbox:*")` y `businessId` de la membresía. |
| `src/app/(panel)/conversaciones/page.tsx` | Bandeja server-rendered con `searchParams` (`f`, `q`, `c`). |
| `src/app/(panel)/conversaciones/*.tsx` | Lista, hilo, composer, filtros y SSE como componentes cliente. |
| `src/app/api/realtime/route.ts` | Exigir sesión y filtrar eventos por negocio. |
| `src/server/tools/registry.ts` | Publicar evento de tiempo real al hacer handoff. |
| `src/server/agent/run-turn.ts` | Publicar evento al detectar urgencia. |

Reglas de dominio:

1. Toda operación recibe `businessId` de la sesión y verifica que la
   conversación pertenece a ese negocio (anti-IDOR).
2. `tomar` falla si otro usuario ya la tiene; un admin puede liberarla.
3. `responder` toma control si nadie la tiene; si otro la tiene, permite
   responder pero no roba la señal. Registra `authorUserId`.
4. En WhatsApp/YCloud, si la ventana de 24 h está cerrada, `responder` devuelve
   error y no crea el mensaje: el texto libre no se puede entregar.
5. En WEB no hay ventana; el mensaje se persiste y se publica por SSE.
6. Cerrar limpia `takenById` y silencia al asistente; reabrir vuelve a `OPEN`.
7. El contenido de los mensajes **no** viaja por `pg_notify`; el SSE solo
   difunde `id`, `businessId`, `type` y, si existe, `conversationId`.

### Interfaz

- Lista: filtros `Atención` (HANDOFF + NEEDS_ATTENTION), `Abiertas`, `Mías`,
  `Cerradas`; búsqueda por nombre o teléfono; canal, último mensaje, hora y
  responsable.
- Detalle: cabecera con contacto, canal, estado, motivo de handoff y acciones;
  hilo cronológico con burbujas por autor; estado de entrega en salientes;
  composer con aviso de ventana cerrada.
- Permisos: `VIEWER` ve todo y no escribe; `AGENT`/`ADMIN`/`OWNER` responden y
  toman control. El servidor lo vuelve a validar.
- Móvil: la lista ocupa la pantalla; al elegir, el detalle aparece con
  `?c=<id>` y un botón “Volver”.
- Estados vacíos, carga y error en lista y detalle.

## Decision

Aceptada el 2026-11-04. Se implementa la bandeja compartida con control humano
blando (`takenById`), mensajes `HUMAN` con autor, SSE autenticado y bloqueo de
texto libre fuera de la ventana de 24 h. El registro formal está en
[ADR-0012](../decisions/0012-inbox-and-human-handoff.md).

## Alternatives Considered

### Alternative A — Asignación por cola con reparto automático
Se descarta en v1: el plan de producto dice “sin asignación” y una clínica
pequeña no necesita reparto. Añade campos, reglas de negocio y una UI de
administración que no se van a usar todavía. `takenById` cubre la necesidad real:
saber quién está atendiendo y evitar que dos personas se pisen.

### Alternative B — Polling cada N segundos en lugar de SSE
Se descarta: el SSE ya existe y el coste de mantener una conexión es menor que
consultar cada pocos segundos. El SSE además permite reaccionar a handoffs del
worker. Se conserva `router.refresh()` como efecto, no como transporte.

### Alternative C — Guardar respuestas humanas como `ASSISTANT` + `authorUserId`
Se descarta: funciona, pero mezcla dos autores distintos en el mismo valor y
obliga a que toda consulta futura recuerde la regla. Un valor `HUMAN` explícito
es más legible, y el motor ya lo trata como `assistant`.

### Alternative D — Permitir texto libre fuera de la ventana de 24 h
Se descarta: Meta/YCloud lo rechazan. La bandeja bloquea con un mensaje claro y
deja la plantilla para la fase de Canales.

## Impact Assessment

| Area | Impact | Notes |
|---|---|---|
| Database | Migración requerida | Enum `HUMAN`, 2 columnas + FKs, 5 valores de `ActivityKind`; sin backfill. |
| API contract | Aditivo | Server actions nuevas; SSE pasa a exigir sesión. |
| Frontend | Nueva página/componentes | Reemplaza el placeholder de `/conversaciones`; nav sin cambios. |
| Tests | Nuevos unit tests | Dominio de inbox con Prisma mockeado; se conserva `run-turn.test.ts`. |
| External API | Sin llamadas nuevas | La respuesta humana reutiliza `enqueueOutbound` y la ventana existente. |
| Infrastructure | Ninguno | Sin recursos nuevos. |
| Observability | Nuevos eventos | `Activity` + `RealtimeEvent`; sin contenido de mensajes en SSE. |
| Security / Compliance | Nueva superficie autenticada | PII de conversaciones; se exige `inbox:view` y se filtra por negocio. |

## Open Questions

1. ¿`takenById` debe bloquear a otro agente o solo avisar? Propuesta: bloquear
   “tomar” si otro lo tiene, pero permitir responder; un admin puede liberar.
2. ¿Hace falta contador de no leídos por usuario en v1? Propuesta: no; se puede
   añadir después con `ConversationRead` sin romper nada.
3. ¿El aviso de handoff a Slack entra en esta fase? Propuesta: no; `Activity` +
   SSE + estado visible ahora, Slack en fase 3.

## Acceptance Criteria

- `/conversaciones` lista las conversaciones del negocio con filtros
  `Atención`, `Abiertas`, `Mías`, `Cerradas` y búsqueda por nombre/teléfono.
- Un `VIEWER` puede abrir la bandeja y leer, pero no ve composer ni acciones de
  control; un `AGENT` sí.
- Al seleccionar una conversación se ven los mensajes en orden cronológico con
  autor diferenciado (`USER`, `ASSISTANT`, `HUMAN`) y hora.
- “Tomar control” cambia el estado a `HANDOFF`, registra `takenById`/`takenAt` y
  publica un evento; `runTurn` no responde mientras el estado no sea `OPEN`.
- “Responder” crea un `Message` con `role=HUMAN` y `authorUserId`; en WhatsApp
  con ventana abierta encola un `OUTBOUND`; con ventana cerrada devuelve error y
  no crea el mensaje.
- “Devolver al asistente” vuelve a `OPEN` y limpia `takenById`.
- “Cerrar” deja `CLOSED`; “Reabrir” vuelve a `OPEN`.
- El handoff de la IA (herramienta o urgencia) publica un evento de tiempo real
  y la conversación aparece en `Atención` sin recargar manualmente.
- `GET /api/realtime` devuelve `401` sin sesión y no reenvía eventos de otro
  negocio.
- La migración se aplica sobre la base actual sin perder conversaciones ni
  mensajes; typecheck, lint y la suite completa pasan.
- No se registra contenido de mensajes en logs ni en el payload de `pg_notify`.
