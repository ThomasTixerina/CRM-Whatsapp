# 0014 — Agenda operativa, contactos por negocio y derechos ARCO

**Date:** 2026-11-05
**Status:** Accepted
**Deciders:** Usuario (aceptación de propuesta 0004), implementación en sesión build
**Proposal:** [0004-agenda-contactos-arco.md](../proposals/0004-agenda-contactos-arco.md)

## Context

El asistente ya creaba citas en dos pasos y la bandeja ya permitía el handoff
humano, pero el negocio no tenía dónde consultar ni operar esas citas. Tampoco
existía una pantalla de contactos: `Contact` era global, su teléfono era único
entre negocios y el borrado de un negocio podía eliminar datos de otro. Los
derechos ARCO (acceso, rectificación, cancelación y oposición) no eran
ejercibles desde el panel, lo que dejaba fuera un requisito vendible.

## Options Considered

### Option A — Agenda de solo lectura y ARCO por SQL manual
- **Pros:** menos código y menos riesgo inmediato.
- **Cons:** el negocio no puede cancelar ni mover una cita; los derechos ARCO
  dependen de la agencia y no dejan auditoría. No cierra el producto.

### Option B — Cancelar y recrear citas al reprogramar
- **Pros:** reutiliza el flujo de dos pasos y evita actualizar Calendar.
- **Cons:** duplica el historial, pierde el vínculo con la conversación y exige
  la misma limpieza de recordatorio y evento.

### Option C — Agenda operativa, contactos aislados y ARCO en el panel (elegida)
- **Pros:** control operativo real, aislamiento multi-negocio y derechos
  ejercibles con auditoría.
- **Cons:** migración con backfill, dos pantallas nuevas y una ruta de export.

## Decision

> Se implementa `/agenda` como vista de día con cancelación y reprogramación,
> `/contactos` con aislamiento por `businessId` y las cuatro acciones ARCO, y
> `GET /api/contactos/[id]/export` para acceso/portabilidad. La agenda excluye
> siempre las conversaciones `isTest` y respeta las reglas de Calendar ya
> decididas en el ADR-0009.

Reglas concretas:

- **Agenda:** navegación día anterior/siguiente/hoy, búsqueda por paciente y
  filtros `Todas` / `Reservadas` / `Canceladas`. Solo se listan citas del negocio
  de la sesión cuya conversación no sea `isTest`.
- **Cancelar:** actualiza `status = CANCELLED`, `cancelledAt` y `cancelReason`;
  omite las tareas `SEND_REMINDER` pendientes con estado `SKIPPED` y motivo; si
  hay conexión y no hay modo seguro, cancela el evento de Calendar
  best-effort; registra `Activity APPOINTMENT_CANCELLED` y publica el evento
  realtime. Es idempotente sobre citas ya canceladas.
- **Reprogramar:** valida horario del negocio, antelación, margen, solapes
  locales y FreeBusy; si FreeBusy no se puede leer, bloquea (ADR-0009). Mueve la
  cita, reprograma el recordatorio y actualiza el evento de Calendar o lo crea si
  aún no existía. Registra `APPOINTMENT_RESCHEDULED`.
- **Contactos:** `Contact.businessId` obligatorio, unicidad `(businessId, phone)`
  y backfill desde conversación, propuesta o cita; si no hay rastro, desde el
  negocio más antiguo. Si queda un contacto sin negocio, la migración falla en
  vez de borrarlo. La ingesta de WhatsApp hace `upsert` por negocio y teléfono.
- **ARCO:** rectificación de nombre, correo y nota (teléfono de solo lectura);
  oposición con `doNotContact` que cancela recordatorios y bloquea envíos de
  prueba, sin impedir respuestas a mensajes entrantes; exportación JSON con
  contacto, conversaciones, mensajes, citas y actividad; borrado con alcance de
  negocio y cancelación de Calendar best-effort.
- **Permisos:** `contacts:write` para `AGENT`/`ADMIN`/`OWNER`,
  `contacts:export` para `ADMIN`/`OWNER`; `contacts:delete` y
  `appointments:write` conservan su alcance. `VIEWER` solo lee.

## Rationale

La agenda y los contactos son las dos superficies que convierten al asistente en
un producto operable: sin ellas el negocio depende de la base de datos para
corregir cualquier cita o dato personal. Aislar `Contact` por negocio elimina un
riesgo real de fuga y borrado cruzado en instalaciones multi-negocio. Reutilizar
las validaciones existentes de citas y la regla de Calendar del ADR-0009 evita
duplicar criterios y mantiene el comportamiento del asistente y del panel
consistentes.

## Consequences

- **Positive:** control operativo de citas; contactos y ARCO ejercibles con
  auditoría; export autenticado y limitado al negocio; ingesta multi-negocio
  segura; Resumen muestra las citas de hoy.
- **Negative / trade-offs:** la agenda es de vista día (la semana queda como
  mejora); el teléfono no se edita para no fusionar identidades; el borrado
  elimina conversaciones y citas en cascada; la reprogramación depende de leer
  FreeBusy y se bloquea si Calendar no responde.
- **Risks:** el backfill usa el negocio más antiguo solo cuando el contacto no
  tiene ningún rastro, lo que podría asignar mal un contacto huérfano en una
  instalación multi-negocio; si queda alguno sin negocio, la migración se detiene
  para revisarlo a mano. Si el token de Google vence, la reprogramación queda
  bloqueada con un mensaje accionable hasta reconectar Calendar. El export
  entrega PII: exige `contacts:export`, limita descargas por usuario y registra
  `CONTACT_EXPORTED`.

## Related Decisions

- [0004](0004-two-step-appointments.md) — la agenda opera sobre las citas que
  crea el flujo de dos pasos.
- [0006](0006-data-classification-and-retention.md) — el export y el borrado
  respetan la clasificación y la auditoría de datos personales.
- [0009](0009-calendar-read-blocking-write-best-effort.md) — FreeBusy bloquea la
  reprogramación; la escritura en Calendar es best-effort.
- [0011](0011-identity-memberships-and-approval.md) — el negocio activo de la
  membresía define el alcance de agenda, contactos y export.
- [0013](0013-probar-isolated-simulator.md) — las conversaciones `isTest` se
  excluyen de agenda y contactos.
