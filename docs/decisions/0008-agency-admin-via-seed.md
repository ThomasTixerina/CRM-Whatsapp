# 0008 — Usuario admin de la agencia creado por el seed

**Date:** 2026-10-27
**Status:** Accepted
**Deciders:** Usuario (ronda de grilling de verificación, sesión build), propuesta original en sesión plan
**Proposal:** [0001-atiende-asistente-whatsapp.md](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

Atiende es un producto que la agencia instala por cliente. La matriz
admin/miembro de la propuesta no definía la identidad de la agencia dentro de
cada instalación: sin un usuario propio, cada soporte empezaría pidiéndole
credenciales al cliente.

## Options Considered

### Option A — Usar las credenciales del cliente
- **Summary:** la agencia entra con la cuenta admin del negocio.
- **Pros:** ningún usuario extra.
- **Cons:** cada soporte depende del cliente; compartir credenciales rompe la auditoría de actividad.

### Option B — Seed crea un admin "agencia" por instalación
- **Summary:** el seed idempotente crea un usuario admin de la agencia con cambio de contraseña forzado en el primer login.
- **Pros:** soporte inmediato; la auditoría conserva quién hizo cada acción.
- **Cons:** una credencial más que proteger por instalación.

### Option C — Panel multi-tenant centralizado para la agencia
- **Summary:** una sola consola de la agencia que abre sesión en todas las instalaciones.
- **Pros:** soporte sin usuarios por cliente.
- **Cons:** es otro producto (SSO, orquestación); fuera de alcance en v1.

## Decision

> El seed de cada instalación crea un usuario **admin "agencia"**, con cambio de
> contraseña forzado en el primer login y su actividad registrada como la de
> cualquier otro admin.

## Rationale

Es la única opción que da soporte inmediato sin construir el panel
multi-tenant (Option C) ni romper la trazabilidad de acciones (Option A). El
seed idempotente ya era criterio de aceptación de la propuesta; el usuario se
añade al mismo paso de arranque.

## Consequences

- **Positive:** la agencia puede atender cualquier instalación sin fricción; el registro en `Activity` mantiene la trazabilidad.
- **Negative / trade-offs:** una cuenta adicional por instalación que se protege igual que la del cliente.
- **Risks:** contraseña inicial sin cambiar — mitigado forzando el cambio en el primer login.

## Related Decisions

- [0003](0003-own-opaque-scrypt-sessions.md) — autenticación propia con sesiones opacas y scrypt.
- [0011](0011-identity-memberships-and-approval.md) — el rol global se sustituye por membresías por negocio; el seed asigna `OWNER`.
