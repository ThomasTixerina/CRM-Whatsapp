# 0003 — Autenticación propia con sesiones opacas y `scrypt`

**Date:** 2026-10-27
**Status:** Accepted
**Deciders:** Dr. Tomás Tijerina, Architect Agent
**Proposal:** [0001 — Atiende](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

El panel es interno del cliente y de la agencia. El primer administrador se crea
con `ADMIN_EMAIL`/`ADMIN_PASSWORD`; el resto de los miembros los crea el
administrador con contraseña temporal y cambio obligatorio en el primer inicio.
No se dispone de servicio de correo para invitaciones ni recuperación.
Auth.js/Runtime App Router sigue en beta y su cambio de modelos introduce
riesgo en la pieza más crítica.

## Options Considered

### Option A — Auth.js (App Router)
- **Summary:** Librería estándar del ecosistema Next.js.
- **Pros:** proveedores sociales, ecosistema.
- **Cons:** versión beta para App Router; inner-model churn; no cubre el flujo
  "admin crea miembro con contraseña temporal".

### Option B — Autenticación propia con sesiones opacas (elegido)
- **Summary:** Tabla `Session` con token opaco hasheado, cookie `HttpOnly`,
  contraseñas con `scrypt`(N=16384, r=8, p=1) + sal.
- **Pros:** control total del flujo de administración de usuarios; sin dependencia
  beta; la expiración y rotación quedan en código auditado, corto y explicito.
- **Cons:** hay que construir y probar rate limit, cookie flags y rotación de
  sesión; el equivocarse aquí es un bug de seguridad.

## Decision

Sesiones opacas propias en PostgreSQL, cookie `HttpOnly` + `SameSite=Lax` +
`Secure` en producción, contraseñas con `scrypt` y sal individual, rotación de
sesión al cambiar contraseña, bloqueo de 5 intentos en 15 minutos por IP y
matriz de roles por ruta (admin / miembro) validada en `server/auth`.

## Rationale

El producto NO usa proveedores sociales; el flujo dominante es interno con
usuarios creados por el administrator. Propio=y corto (≈1 espejo) y sin
dependencias en beta en la superficie más auditable del sistema.

## Consequences

- **Positive:** flujo de alta de membresía con cambio forzado; cerrando sesión
  se revoca el hash; el reset del administrador es explícito y auditado.
- **Negative / trade-offs:** sin recuperación automática de contraseña (decisión
  de alcance, no del ADR).
- **Risks:** errores criptográficos caseros — mitigación: usar la módulo `crypto`
  de Node tal cual (sin inventar primitivas), tests de vector de hash y revisión
  `reviewer` en cada fase.

## Related Decisions

- [0006](0006-data-classification-and-retention.md) — `User`/`Session` son confidenciales, hash y expiración.
