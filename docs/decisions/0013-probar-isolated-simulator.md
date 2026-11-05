# 0013 — Simulador de Probar aislado con conversaciones `isTest`

**Date:** 2026-11-04
**Status:** Accepted
**Deciders:** Usuario (pruebas de conocimiento), implementación en sesión build
**Proposal:** [0003-simulador-probar.md](../proposals/0003-simulador-probar.md)

## Context

Probar era una maqueta estática. El usuario necesitaba validar el conocimiento,
el tono y las herramientas antes de atender clientes reales, y el Enter debía
enviar de forma natural sin recargar la pantalla. La prueba no podía enviar
WhatsApp ni crear eventos reales en Google Calendar.

## Options Considered

### Option A — Reutilizar el widget público y el worker
- **Pros:** reutiliza cola y SSE.
- **Cons:** debounce de 8 s, worker asíncrono y autenticación adicional; lento
  para iterar conocimiento.

### Option B — Server action con `revalidatePath`
- **Pros:** menos piezas.
- **Cons:** el refresco RSC aborta el POST y deja el composer colgado; no es un
  buen transporte para un chat.

### Option C — Simulador real con ruta HTTP y `isTest` (elegida)
- **Pros:** misma lógica que producción, respuesta inmediata, aislamiento total
  y estado local en el cliente.
- **Cons:** una ruta y un flag nuevos; el modelo puede tardar.

## Decision

> Probar ejecuta el mismo `runTurn` que el canal real sobre una conversación
> `Conversation.isTest`, servida por `POST /api/probar/message` y reiniciable con
> `POST /api/probar/reset`. Las citas se simulan (sin Calendar ni recordatorio) y
> las conversaciones de prueba se excluyen de la bandeja y las métricas.

Reglas concretas:

- `Conversation.isTest` es `false` por defecto; la bandeja filtra siempre
  `isTest: false`.
- Una prueba por usuario (`meta.probarOwnerId`); “Nueva” borra la anterior.
- El chat usa `fetch` y estado local; Enter llama al mismo `submit` que el botón,
  con un candado síncrono contra dobles envíos.
- `runTurn` recibe `isTest`; `confirmAppointment` acepta `simulate` y omite
  `finalizeAppointment` (recordatorio + Calendar). La cita local y el draft se
  borran con la conversación.
- Acceso con `inbox:reply`; `VIEWER` no simula.

## Rationale

Es la única opción que usa el motor real sin efectos externos y sin la latencia
del worker. El flag `isTest` mantiene la bandeja limpia y permite que las
herramientas se comporten distinto sin duplicar el motor. La ruta HTTP evita el
ciclo RSC que abortaba el POST y hace que Enter sea predecible.

## Consequences

- **Positive:** validación real de conocimiento y herramientas; Enter fluido; cero
  mensajes a clientes y cero eventos en Calendar; misma configuración que
  producción.
- **Negative / trade-offs:** una prueba por usuario y sin historial de pruebas
  anteriores; la respuesta depende de OpenRouter y puede tardar.
- **Risks:** si el modelo falla, el mensaje del usuario queda guardado pero sin
  respuesta; se mitiga mostrando el error y permitiendo reintentar. El costo de
  tokens de las pruebas es real.

## Related Decisions

- [0002](0002-postgresql-as-queue-and-bus.md) — el motor real sigue usando la
  misma cola para WhatsApp; Probar lo invoca directo.
- [0004](0004-two-step-appointments.md) — la confirmación simulada conserva el
  flujo de dos pasos sin escribir fuera.
- [0011](0011-identity-memberships-and-approval.md) — `inbox:reply` decide quién
  puede probar.
- [0012](0012-inbox-and-human-handoff.md) — la bandeja excluye las pruebas.
