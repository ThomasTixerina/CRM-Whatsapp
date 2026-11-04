# 0011 — Identidad por membresías, Google opcional y registro con aprobación

**Date:** 2026-11-04
**Status:** Accepted
**Deciders:** Usuario (fase 1 de la propuesta de cierre), implementación en sesión build
**Proposal:** [0001-atiende-asistente-whatsapp.md](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

La fase 1 del cierre de Atiende tenía que resolver cuatro huecos de identidad:

1. `User.role` era global (`ADMIN`/`MEMBER`), pero el rol es una propiedad de la
   relación con el negocio. Una persona puede ser propietaria de una clínica y
   lectora de otra sin duplicar cuentas.
2. Google era la única vía práctica de alta, pero muchas clínicas no tienen
   Workspace ni quieren depender de Google. La contraseña debía quedar como
   respaldo permanente.
3. El alta no podía ser abierta (cualquiera vería datos de pacientes) ni solo
   por invitación (fricción para recepción). Hacía falta solicitud con
   aprobación del administrador.
4. El cliente OAuth de Calendar concedía acceso al calendario; usarlo también
   para iniciar sesión mezclaba dos permisos distintos.

## Options Considered

### Option A — Mantener el rol global
- **Pros:** cero migración.
- **Cons:** impide multi-negocio y no distingue propietario de administrador;
  los guards siguen preguntando por un rol crudo en 25 sitios.

### Option B — Solo invitación
- **Pros:** máxima seguridad; nadie entra sin que un admin lo cree.
- **Cons:** cada alta depende de que el admin esté disponible y comparta un
  enlace; mala experiencia para recepción y soporte.

### Option C — Membresías + aprobación + Google opcional (elegida)
- **Pros:** el rol vive donde corresponde; el admin aprueba sin construir
  infraestructura de correo; la contraseña sigue funcionando sin Google; cada
  cliente OAuth conserva su permiso mínimo.
- **Cons:** más entidades (`Membership`, `Invitation`, `AccessRequest`), una
  migración con backfill y dos clientes de Google que configurar.

## Decision

> El acceso se modela con `Membership(userId, businessId, role)` y roles
> `OWNER`/`ADMIN`/`AGENT`/`VIEWER`. `User.role` desaparece. Los guards piden
> capacidades (`requireCapability`), no roles. El registro por defecto es
> `approval`: la persona prueba su identidad, queda sin membresía y un admin
> aprueba o rechaza. Google es opcional y usa un cliente OAuth separado del de
> Calendar; la contraseña es un respaldo permanente.

Reglas concretas:

- **Capacidades** en `src/lib/permissions.ts`: `summary:view`, `activity:view`,
  `inbox:*`, `appointments:*`, `contacts:*`, `config:*`, `channels:write`,
  `integrations:write`, `users:manage`, `business:delete`. Son acumulativas:
  `VIEWER ⊆ AGENT ⊆ ADMIN ⊆ OWNER`.
- **Registro** con `REGISTRATION_MODE=invite|approval|open` (por defecto
  `approval`). Una sesión sin membresía no ve ningún dato: todo guard la manda a
  `/solicitar-acceso`.
- **Invitaciones** de un solo uso, 7 días, token crudo nunca almacenado (solo
  SHA-256) y enlace copiable una sola vez. Sin infraestructura de correo.
- **Google Identidad** usa `GOOGLE_AUTH_CLIENT_ID/SECRET/REDIRECT_URI` con
  scopes `openid email profile`; Calendar conserva `GOOGLE_*` y sus scopes.
- **Propietario** (`OWNER`) solo se asigna desde la base de datos; la interfaz
  asigna `ADMIN`/`AGENT`/`VIEWER`. Siempre debe quedar al menos un `OWNER`.
- **Desactivar** un usuario (`User.isActive=false`) borra sus sesiones y bloquea
  el login sin eliminar su historial.

## Rationale

Es la única opción que resuelve los cuatro huecos sin construir un panel
multi-tenant ni un servidor de correo. La matriz de capacidades concentra la
autorización en un archivo y deja la puerta abierta a multi-clínica sin
reescribir los guards. El cliente OAuth separado evita que iniciar sesión
conceda acceso al calendario de la clínica, y la contraseña garantiza que una
instalación sin Google siga siendo vendible.

## Consequences

- **Positive:** roles correctos por negocio; alta autoservicio con control del
  admin; Google y contraseña conviven; migración con backfill verificada
  (`ADMIN → OWNER`, `MEMBER → AGENT` en el negocio más antiguo); 38 pruebas
  nuevas cubren la matriz, el id_token OIDC y las invitaciones.
- **Negative / trade-offs:** más tablas y una migración; el enlace de invitación
  se comparte a mano hasta que exista correo; el índice único parcial de
  solicitudes pendientes no se puede declarar en Prisma y vive solo en SQL.
- **Risks:** el límite de intentos de login sigue en memoria del proceso (fase 6
  lo mueve a Redis/Postgres); el propietario único exige operar con cuidado
  desde la base de datos; `REGISTRATION_MODE=open` crea lectores automáticamente
  y solo debe usarse en un SaaS multi-clínica.

## Related Decisions

- [0003](0003-own-opaque-scrypt-sessions.md) — sesiones opacas y scrypt; la
  contraseña sigue siendo el respaldo.
- [0005](0005-versioned-encryption.md) — cifrado de secretos de integración;
  los tokens de Calendar siguen cifrados.
- [0008](0008-agency-admin-via-seed.md) — el seed crea el administrador; ahora
  lo hace propietario del negocio inicial.
