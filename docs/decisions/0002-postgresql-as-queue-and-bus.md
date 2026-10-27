# 0002 — PostgreSQL como estado, cola y bus en lugar de corredor externo

**Date:** 2026-10-27
**Status:** Accepted
**Deciders:** Dr. Tomás Tijerina, Architect Agent
**Proposal:** [0001 — Atiende](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

`web` y `worker` necesitan coordinarse: turnos de IA (con debounce de 8 s),
tareas programadas, comandos de canal, eventos de tiempo real del panel y
detección de worker caído. El despliegue de producción es un único
`docker-compose.yml` en un VPS detrás del Traefik del anfitrión; cada pieza
extra es una pieza que el servidor tiene que sostener.

## Options Considered

### Option A — Redis + cola durable
- **Summary:** Broker externo para jobs, delays y pubsub.
- **Pros:** patrones maduros de cola y retry.
- **Cons:** un servicio más en compose con su propio volumen y monitorización.

### Option B — PostgreSQL con `SKIP LOCKED`, advisory lock y `LISTEN/NOTIFY` (elegido)
- **Summary:** La base obligatoria del producto hace de cola, temporizador y bus.
- **Pros:** cero piezas nuevas; jobs durables y reanudables; `AgentJob` conserva
  la trazabilidad; hearbeats y sola-instancia con advisory lock.
- **Cons:** la base es punto crítico; hay que purgar `RealtimeEvent` y jobs viejos.

### Option C — Llamadas directas web → worker
- **Summary:** Que `web` ejecute sus propios turnos sin pasar por cola.
- **Pros:** menos latencia para el widget.
- **Cons:** dos cerebros; duplicar deduplicación y debounce; el panel deja de ver
  una única cola.

## Decision

PostgreSQL es fuente de verdad, cola y bus: `AgentJob` con `FOR UPDATE SKIP
LOCKED` + debounce, `ScheduledTask` con ventana de recuperación, `ChannelCommand`
para el canal, `RealtimeEvent` para SSE, `WorkerHeartbeat` para la salud del
worker, y un advisory lock de liderazgo en el arranque del worker.

## Rationale

El despliegue mono-servidor no justifica Redis; menos servicios son menos puntos
de falla que el dueño de un negocio pequeño tiene que sostener, y las tablas de
jobs ya deben existir como registro auditable del sistema.

## Consequences

- **Positive:** una imagen, una base; captura de trazas con IDs; todo es
  auditable al ser tablas.
- **Negative / trade-offs:** purga obligatoria (ventana 72 h/30 días) para no
  hinchas `RealtimeEvent`; nada de hot loops contra `LISTEN/NOTIFY` por turno.
- **Risks:** colas grandes si OpenRouter queda caído —mitigación: ventana de
  recuperación y además el via de Recomendados.

## Related Decisions

- [0001](0001-whatsapp-dual-provider.md) — los `ChannelCommand` alimentan los dos adaptadores de canal.
- [0004](0004-two-step-appointments.md) — el flujo de confirmación vive como job, pollable e idempotente.
- [0006](0006-data-classification-and-retention.md) — las tablas de cola tienen política de purga.
