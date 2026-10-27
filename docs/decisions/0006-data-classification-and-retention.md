# 0006 — Clasificación de datos, retención técnica y alcance del borrado manual

**Date:** 2026-10-27
**Status:** Accepted
**Deciders:** Dr. Tomás Tijerina, Architect Agent
**Proposal:** [0001 — Atiende](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

En una clínica dental, el contenido de las conversaciones puede incluir datos de
salud (sensibles), el resto son PII clásica (nombre, teléfono) o credenciales.
El producto además decidió no tener retención automática de conversaciones: sin
una clasificación explícita y un borrado manual confiable, los datos quedan
sin salida y la integración de Google exige una URL de política de privacidad.

## Options Considered

### Option A — Todo confidencial y sin borrado
- **Pros:** sub-classificación innecesaria.
- **Cons:** sin salida para el negocio; choca con requisitos de Google; deja
  datos de salud indefinidos en los logs.

### Option B — Clasificación por entidad con manejo específico (elegido)
- **Summary:** Cada entidad declara su clase de datos y el manejo resultante
  (cifrado, logs redactados, purga técnica, alcance de borrado).
- **Pros:** conducta verificable por entidad; el borrado manual tiene un alcance
  claro y auditable; los logs quedan limpios.
- **Cons:** hay que mantener la matriz al añadir entidades.

## Decision

La matriz de clasificación es la siguiente y obliga al manejo indicado:

| Entidad | Clase | Manejo |
|---|---|---|
| `Conversation`, `Message` | PII + potencialmente salud | Sin contenido en logs, borrado manual completo |
| `Contact`, `ContactIdentity` | PII | Borra junto con sus conversaciones |
| `Appointment`, `AppointmentDraft` | PII | Se cancelan los eventos en Calendar asociados |
| `OAuthAccount`, `IntegrationSecret` | Confidencial | AES-256-GCM v1, nunca al navegador ni a logs |
| `User`, `Session` | Confidencial | Hash de contraseña y token, expira a 30 días inactivo |
| `Business`, `Service`, `Faq`, `AssistantBehavior` | Interno | Sin manejo especial |
| `AgentJob`, `RealtimeEvent`, `WebhookDelivery` | Interno técnico | Purga automática (72 h / 30 días) |

El borrado manual borra por contacto: mensajes, conversaciones, citas y
propuestas; cancela los eventos de Google Calendar que creó el asistente; deja
registro en `Activity`. La retención de conversaciones es decisión del negocio,
sin purga automática.

## Rationale

Los registros técnicos (colas, eventos, entregas) no necesitan conservarse
indefinidamente y sí inflarían la base; separarlos de los datos del negocio
permite purgar sin tocar decisiones de privacidad. El contenido de mensajes en
logs expondría datos de salud en texto plano sin necesidad funcional.

## Consequences

- **Positive:** logs limpios; base sin crecimiento sin control; el borrado
  deja una sola traza auditable en `Activity`.
- **Negative / trade-offs:** el borrado manual no elimina filas en la hoja de
  Google Sheets ni correos ya enviados (documentado).
- **Risks:** nueva entidad sin clasificar en el futuro — mitigación: la matriz
  vive en este ADR y el `reviewer` lo revisa en cada fase.

## Related Decisions

- [0002](0002-postgresql-as-queue-and-bus.md) — purga de tablas de cola.
- [0003](0003-own-opaque-scrypt-sessions.md) — hash y expiración de sesiones.
- [0004](0004-two-step-appointments.md) — cancelación Calendar en el borrado.
- [0005](0005-versioned-encryption.md) — cifrado de credenciales.
