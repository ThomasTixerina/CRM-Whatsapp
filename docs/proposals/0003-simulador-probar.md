# 0003 — Simulador de Probar aislado del canal real

**Date:** 2026-11-04
**Status:** Accepted
**Author:** Architect Agent
**Related ADRs:** [0002](../decisions/0002-postgresql-as-queue-and-bus.md) · [0004](../decisions/0004-two-step-appointments.md) · [0011](../decisions/0011-identity-memberships-and-approval.md) · [0012](../decisions/0012-inbox-and-human-handoff.md) · [0013](../decisions/0013-probar-isolated-simulator.md)

## Problem Statement

La pantalla **Probar** era una maqueta: globos escritos a mano y un texto que
decía “la simulación se activa en la fase 2”. Cambiar conocimiento, tono,
servicios o FAQs no se reflejaba, así que no servía para validar la
configuración antes de atender a un cliente real. Además, al no haber un campo
de chat, el foco quedaba en la navegación y Enter podía recargar la pantalla en
lugar de enviar.

## Proposed Solution

Convertir Probar en un **simulador real** que use el mismo motor y el mismo
prompt que WhatsApp, pero con aislamiento total:

- La conversación se marca `isTest = true` y se excluye de la bandeja, los
  contadores y las métricas.
- Se llama a `runTurn` (prompt + OpenRouter + herramientas) desde una ruta HTTP
  autenticada. El cliente mantiene los mensajes en estado local y los añade al
  recibir la respuesta, sin refresco RSC ni recarga.
- Las herramientas saben que están en prueba: `propose_appointment` guarda el
  draft interno, `confirm_appointment` crea la cita local pero **no** escribe en
  Google Calendar ni programa recordatorio, y el handoff/urgencia se marca como
  simulado.
- “Nueva conversación” borra la prueba anterior y crea otra.
- Acceso para `AGENT`/`ADMIN`/`OWNER` (`inbox:reply`), no para `VIEWER`.

```mermaid
sequenceDiagram
    participant U as Usuario
    participant UI as Panel /probar
    participant API as POST /api/probar/message
    participant DB as PostgreSQL
    participant AI as runTurn + OpenRouter

    U->>UI: escribe y pulsa Enter
    UI->>API: { text }
    API->>DB: Message(USER) en conversación isTest
    API->>AI: runTurn (mismo prompt y herramientas)
    AI->>DB: Message(ASSISTANT) + Activity simulada
    API-->>UI: { messages, status }
    UI->>UI: añade mensajes y enfoca el composer
```

Modelo:

```mermaid
erDiagram
    CONVERSATION {
        string id PK
        string businessId FK
        boolean isTest
        string status
    }
    MESSAGE {
        string id PK
        string conversationId FK
        string role
        string content
    }
    CONVERSATION ||--o{ MESSAGE : "contiene"
```

## Alternatives Considered

### Alternative A — Reutilizar el widget público y esperar al worker
- **Pros:** reutiliza la cola y el SSE.
- **Cons:** el debounce de 8 s y el worker hacen la prueba lenta; además el
  widget es anónimo y habría que añadir autenticación y polling.

### Alternative B — Server action con `revalidatePath`
- **Pros:** menos código.
- **Cons:** el refresco RSC compite con la respuesta del action y puede abortar
  el POST; en la práctica dejaba el composer colgado. El chat necesita estado
  local, no un refresh de ruta.

### Alternative C — Mantener la maqueta
- **Pros:** cero cambios.
- **Cons:** no valida conocimiento ni herramientas; el usuario no puede confiar
  en lo que ve antes de atender a un cliente.

## Decision

Aceptada el 2026-11-04. Probar usa `runTurn` real sobre una conversación
`isTest`, servida por `POST /api/probar/message`, con citas simuladas y sin
efectos externos. El historial se conserva por usuario y se reinicia con
“Nueva conversación”.

## Impact Assessment

| Area | Impact | Notes |
|---|---|---|
| Database | Migración aditiva | `Conversation.isTest` + índice; sin backfill. |
| API contract | Nuevas rutas | `POST /api/probar/message`, `POST /api/probar/reset`. |
| Frontend | Reescritura de Probar | Chat real, composer con Enter, estado local, contador de conocimiento. |
| Tests | Nuevas pruebas | Dominio de Probar; se conservan inbox y run-turn. |
| External API | OpenRouter | Se llama al mismo modelo; no se toca WhatsApp ni Calendar. |
| Infrastructure | Ninguno | Sin recursos nuevos. |
| Observability | Activity simulada | Los eventos de la prueba se marcan `simulated`. |
| Security | Superficie autenticada | `inbox:reply`, negocio de la sesión, conversaciones aisladas. |

## Open Questions

1. ¿El simulador debe permitir elegir un modelo distinto al del negocio?
   Propuesta: no en v1; usa el modelo configurado para no validar algo distinto.
2. ¿Se deben conservar todas las pruebas históricas? Propuesta: una por usuario,
   reiniciable; el historial viejo se borra al pulsar “Nueva”.

## Acceptance Criteria

- `/probar` muestra un chat real con el mismo nombre, avatar, bienvenida,
  conocimiento y modelo del negocio.
- Escribir y pulsar **Enter** envía el mensaje sin recargar ni navegar; el foco
  vuelve al composer y el texto se limpia.
- La respuesta la genera `runTurn` con el prompt y las herramientas reales.
- La conversación no aparece en `/conversaciones` ni en los contadores.
- No se envía WhatsApp y `confirm_appointment` no escribe en Google Calendar ni
  programa recordatorio.
- “Nueva conversación” limpia el hilo y permite empezar de cero.
- `VIEWER` no puede acceder; `AGENT`/`ADMIN`/`OWNER` sí.
- Typecheck, lint y suite completa pasan; la migración se aplica sin pérdida de
  datos.
