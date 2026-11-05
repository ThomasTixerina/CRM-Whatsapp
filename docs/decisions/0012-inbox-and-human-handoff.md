# 0012 — Bandeja compartida con control humano y respuesta de persona

**Date:** 2026-11-04
**Status:** Accepted
**Deciders:** Usuario (fase 2 del cierre), implementación en sesión build
**Proposal:** [0002-bandeja-conversaciones-y-handoff.md](../proposals/0002-bandeja-conversaciones-y-handoff.md)

## Context

El motor de IA ya podía marcar una conversación como `HANDOFF` o
`NEEDS_ATTENTION`, pero el panel no mostraba nada: `/conversaciones` era un
placeholder. El traspaso solo quedaba en `Activity` y nadie podía leer el
historial ni responder como persona. Para que una clínica opere Atiende hace
falta una bandeja compartida, con control humano explícito y silencio inmediato
del asistente cuando alguien toma la conversación.

## Options Considered

### Option A — Asignación por cola con reparto automático
- **Summary:** asignar cada conversación a un agente y repartir por turnos.
- **Pros:** reparto explícito y métricas por persona.
- **Cons:** complejidad de cola, reglas de negocio y administración que una
  clínica pequeña no necesita; el plan de producto pedía “sin asignación” en v1.

### Option B — Solo polling en la bandeja
- **Summary:** refrescar la lista cada pocos segundos.
- **Pros:** simple, sin conexión persistente.
- **Cons:** el SSE ya existía; el polling añade latencia y carga innecesaria.

### Option C — Guardar respuestas humanas como `ASSISTANT` + `authorUserId`
- **Summary:** reutilizar el rol existente y distinguir por el autor.
- **Pros:** cero cambios de enum.
- **Cons:** mezcla dos autores en el mismo valor y obliga a que toda consulta
  futura recuerde la regla; el historial del modelo ya trata todo lo que no es
  `USER` como `assistant`.

### Option D — Permitir texto libre fuera de la ventana de 24 h
- **Summary:** que el agente escriba igual y el proveedor decida.
- **Pros:** ninguna restricción en la UI.
- **Cons:** Meta/YCloud rechazan el mensaje; el usuario perdería el texto.

### Option E — Bandeja compartida + control suave + `HUMAN` + SSE (elegida)
- **Summary:** lista compartida, `takenById` como señal de control, mensajes
  `HUMAN`, SSE autenticado y bloqueo explícito fuera de la ventana.
- **Pros:** cubre la operación real sin construir una cola; el silencio de la IA
  sale gratis porque `runTurn` ya exige `OPEN`; la UI distingue autores y estados.
- **Cons:** no hay reparto automático ni no-leídos por usuario todavía.

## Decision

> La bandeja es compartida. `Conversation.takenById/takenAt` registra quién tiene
> el control (señal blanda, no asignación rígida); una respuesta humana se guarda
> como `Message.role = HUMAN` con `authorUserId`; las acciones se protegen con
> `requireCapability("inbox:*")`; el SSE exige sesión, filtra por negocio y usa un
> único listener compartido; y el texto libre se bloquea si la ventana de 24 h de
> YCloud está cerrada.

Reglas concretas:

- **Tomar control** cambia la conversación a `HANDOFF` y silencia al asistente.
  Si otra persona ya la tiene, no se puede tomar; un `ADMIN`/`OWNER` puede
  liberarla.
- **Responder** crea `Message(HUMAN)` y toma el control si estaba libre. Si otro
  la tiene, permite responder sin robar la señal.
- **Devolver al asistente** vuelve a `OPEN` y limpia el control.
- **Cerrar** deja `CLOSED` y limpia el control; **reabrir** vuelve a `OPEN`.
- **SSE** difunde solo metadatos (`id`, `businessId`, `type`, `conversationId`);
  nunca contenido de mensajes. La bandeja se refresca con `router.refresh()`.
- **Ventana de 24 h**: en WhatsApp/YCloud, si está cerrada, la respuesta libre se
  rechaza antes de crear el mensaje.
- Fuera de v1: asignación por cola, contador de no leídos por usuario, selector
  de plantillas y aviso a Slack/webhook.

## Rationale

Es la opción que resuelve el hueco operativo con el menor número de conceptos
nuevos. `takenById` da visibilidad sin imponer un reparto que el producto no
quiere; `HUMAN` mantiene el historial legible y el motor sigue funcionando porque
`runTurn` ya ignora conversaciones que no están `OPEN`. El SSE existente se
reutiliza, pero con autenticación y un solo listener para no abrir una conexión
por pestaña. Bloquear el texto libre fuera de ventana evita prometer una entrega
que Meta rechazaría.

## Consequences

- **Positive:** el handoff deja de ser invisible; una persona puede leer, tomar
  control, responder y devolver la conversación; el asistente se calla sin lógica
  nueva; la bandeja se actualiza en vivo; el rol `VIEWER` queda solo lectura.
- **Negative / trade-offs:** sin reparto automático ni no-leídos por usuario; la
  bandeja carga hasta 50 conversaciones y 200 mensajes por hilo; el SSE es un
  proceso por instancia (no multi-réplica).
- **Risks:** si el SSE o la base local cierran conexiones, el pool de Prisma puede
  reutilizar una conexión muerta (P1017); se mitiga con `idleTimeout` corto en
  desarrollo y reconexión del cliente. En producción, el SSE necesitará un bus
  compartido si hay varias réplicas.

## Related Decisions

- [0002](0002-postgresql-as-queue-and-bus.md) — la cola y los eventos de tiempo
  real siguen en PostgreSQL.
- [0003](0003-own-opaque-scrypt-sessions.md) — el SSE exige la misma sesión.
- [0006](0006-data-classification-and-retention.md) — los mensajes son PII; el
  SSE solo lleva metadatos.
- [0011](0011-identity-memberships-and-approval.md) — las capacidades
  `inbox:view`, `inbox:reply` e `inbox:take` vienen de la membresía.
