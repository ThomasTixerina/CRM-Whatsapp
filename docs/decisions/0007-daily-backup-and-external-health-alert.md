# 0007 — Backup diario automático y alerta externa de salud

**Date:** 2026-10-27
**Status:** Accepted
**Deciders:** Usuario (ronda de grilling de verificación, sesión build), propuesta original en sesión plan
**Proposal:** [0001-atiende-asistente-whatsapp.md](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

Atiende se instala por cliente en un VPS de Hostinger detrás del Traefik del
anfitrión. El plan de rollback original dependía de un `pg_dump` manual previo a
cada versión, y el único aviso de worker caído vivía dentro del panel, que
nadie del equipo del cliente está mirando. En una instalación en manos de
terceros, perder la base del negocio o quedarse sin asistente en silencio son
los dos fallos más caros posibles.

## Options Considered

### Option A — Backup manual documentado (estado original del addendum)
- **Summary:** `pg_dump` a mano antes de cada cambio de versión.
- **Pros:** cero código, cero cron.
- **Cons:** depende de la disciplina humana; no cubre fallos entre versiones; nadie restaura hasta que urge.

### Option B — Cron de backup + alerta de salud en el propio compose
- **Summary:** `pg_dump` diario programado con retención de 7 días y `/api/health` con el heartbeat del worker que dispara un webhook opcional de alerta.
- **Pros:** automático, sin dependencias ni cuentas externas, restauración comprobable.
- **Cons:** consume disco del anfitrión; la alerta exige configurar un webhook.

### Option C — Servicio SaaS de backup y monitorización
- **Summary:** herramienta externa de backup/uptime contratada por instalación.
- **Pros:** alertas ricas sin código propio.
- **Cons:** coste mensual por cliente, otra cuenta que configurar, superficie de integración repetida por instalación.

## Decision

> Cada instalación corre un cron diario de `pg_dump` al disco del anfitrión con
> retención de 7 días, y expone `/api/health` con el estado del worker y su
> último heartbeat; el compose configura opcionalmente un webhook externo
> (Slack/Telegram) que avisa a la agencia cuando el worker o el sitio dejan de
> responder.

## Rationale

La Option B cubre los dos fallos silenciosos (pérdida de datos y caída no
vista) sin añadir piezas ni cuentas por cliente, y se mantiene dentro de la
regla de "una imagen, un compose, cero puertos publicados". El SaaS (Option C)
repite por cliente lo que el webhook hace en una línea; el manual (Option A) es
lo que ya demostró no ocurrir.

## Consequences

- **Positive:** restauración comprobable desde el dump más reciente; la agencia se entera de una caída sin vigilar paneles.
- **Negative / trade-offs:** el disco del anfitrión guarda ~7 dumps; la restauración sigue siendo manual y documentada.
- **Risks:** disco lleno si el dump crece — mitigado con la retención de 7 días; el webhook depende de un canal externo y queda como configuración opcional.

## Related Decisions

- [0002](0002-postgresql-as-queue-and-bus.md) — PostgreSQL como fuente de verdad: lo que el backup respalda.
- [0006](0006-data-classification-and-retention.md) — retención técnica de datos operativos.
