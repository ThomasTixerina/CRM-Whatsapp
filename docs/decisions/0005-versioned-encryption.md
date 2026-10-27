# 0005 — Cifrado versionado AES-256-GCM para tokens y secretos

**Date:** 2026-10-27
**Status:** Accepted
**Deciders:** Dr. Tomás Tijerina, Architect Agent
**Proposal:** [0001 — Atiende](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

La aplicación guarda tokens de OAuth (Google), API keys (YCloud, Stripe) y
webhook secrets (Slack, Webhooks, YCloud) en la base. También necesita rotar la
`ENCRYPTION_KEY` sin romper los registros existentes, y recuperar datos si
comprometen la clave.

## Options Considered

### Option A — Sin cifrado o variable de entorno
- **Summary:** Tokens en la base como texto plano.
- **Pros:** simple.
- **Cons:** dump de base de datos = todas las cuentas del cliente filtradas.

### Option B — Cifrado con clave única y sin versión
- **Summary:** AES-256-GCM con la clave de entorno y un único formato en claro.
- **Pros:** simple y corto.
- **Cons:** no hay espacio para versionar la clave por registro; rotar la clave
  invalida todos los tokens guardados de inmediato.

### Option C — Cifrado versionado (elegido)
- **Summary:** El payload guardado empieza con `v1:`; `v1:iv:tag:payload` permite
  introducir `v2` sin romper registros existentes.
- **Pros:** rotación factible (re-cifrado progresivo); los datos legacy son
  legibles; cada registro declara su versión.
- **Cons:** necesita procedimiento documentado de rotación con re-cifrado y
  respaldo de la clave.

## Decision

Los tokens y secretos se cifran con AES-256-GCM (`ENCRYPTION_KEY` de 32 bytes,
base64) en el formato versionado `v1:iv:tag:ciphertext`. Los tokens nunca pasan
al navegador ni a los logs; la interfaz solo indica la cuenta conectada y esta
cifrado, sin devolver el valor completo. La rotación introduce la clave `v2`
mediante procedimiento documentado de re-cifrado progresivo en el README.

## Rationale

La rotación no planificada es el modo de falla estándar: todos los tokens
guardados con la clave vieja quedarían irrecuperables. El prefix de versión lo
permite no romper estos tokens.

## Consequences

- **Positive:** el dump de la DB no expone credenciales; rotación factible;
  cada registro es legible con la clave que le corresponde.
- **Negative / trade-offs:** la pérdida de `ENCRYPTION_KEY` invalida los tokens
  (documentado; el administrador reconecta las integraciones desde el panel).
- **Risks:** pérdida de la clave de entorno — mitigación: procedimiento de
  respaldo manual documentado (el `.env` de producción se respalda con el
  volumen de la base).

## Related Decisions

- [0001](0001-whatsapp-dual-provider.md) — la sesión de Baileys en volumen no
  pasa por este cifrado (es un archivo aparte, con su propio volumen).
- [0006](0006-data-classification-and-retention.md) — `OAuthAccount` y
  `IntegrationSecret` son confidenciales.
