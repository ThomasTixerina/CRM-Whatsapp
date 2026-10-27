# 0001 — Canal dual de WhatsApp detrás de una interfaz de proveedor

**Date:** 2026-10-27
**Status:** Accepted
**Deciders:** Dr. Tomás Tijerina (dueño del producto), Architect Agent
**Proposal:** [0001 — Atiende](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

El mismo dominio de conversación y agenda corre sobre dos realidades de
transporte: **YCloud** (BSP oficial de Meta: requiere WABA, número registrado,
plantillas aprobadas, ventana de 24 h y webhooks públicos firmados) y
**Baileys** (conexión no oficial: sin ninguna de esas restricciones, pero con
riesgo de bloqueo del número y sin garantías de estabilidad). La agencia
instala por cliente y el desarrollo local no siempre puede depender de cuentas
externas activas.

## Options Considered

### Option A — Solo YCloud
- **Summary:** Toda la install usa la API oficial.
- **Pros:** estable, soportado, sin riesgo de bloqueo.
- **Cons:** cualquier prueba exige WABA, número y aprobación de plantillas; sin
  canal de demostración válido.

### Option B — Solo Baileys
- **Summary:** Socket no oficial como único canal.
- **Pros:** gratis, sin plantillas ni ventana, sin URL pública.
- **Cons:** el número del cliente queda expuesto a bloqueo y a seguir los cambios
  de protocolo de WhatsApp sin soporte oficial.

### Option C — Dos productos
- **Summary:** Edición YCloud y edición Baileys separadas.
- **Pros:** cada una simple.
- **Cons:** doble mantenimiento, pruebas y soporte; la versión informal no aporta
  nada al cliente.

### Option D — Una app con interfaz de proveedor (elegido)
- **Summary:** `WhatsAppProvider` guarda un stub con capacidades; YCloud por defecto y Baileys tras flag + warn UI.
- **Pros:** la misma lógica de dominio sirve ambos; pruebas pueden hacerse sin cuentas externas; el panel se adapta vía capacidades.
- **Cons:** cada prestación específica de canal se entra por flag de capacidad y
  hay que mantener dos adaptadores.

## Decision

Una sola aplicación con interfaz `WhatsAppProvider`. `YCloudProvider` es canal por defecto y de producción; `BaileysProvider` es canal de pruebas,
activado por `WHATSAPP_BAILEYS_ENABLED` (encendido en desarrollo, apagado por
defecto en producción); un solo proveedor activo por instalación, con cambio
explícito y confirmación desde Canales.

## Rationale

El dominio —contactos, conversaciones, turnos, agenda, handoff— es idéntico en
ambos canales; varia el transporte, la ventana de servicio, las plantillas y la
sesión. Las capacidades declaradas (`requiresPublicWebhook`, `messagingWindow`,
`supportsTemplates`, `supportsTyping`, `supportsQr`) permiten adaptar la UI sin
bifurcar, y Baileys desbloquea pruebas reales la misma semana sin Meta.

## Consequences

- **Positive:** un cerebro y una bandeja; la Fase 4 se verifica sin depender de
  cuentas externas; las capacidades relativan la UI de ventana y plantillas.
- **Negative / trade-offs:** mantener dos adaptadores; herramientas de canal con
  paths condicionales.
- **Risks:** bloqueo del número de Baileys —mitigación: chip desechable obligatorio
  y aviso permanente UI/README; romimientos por actualizaciones de protocolo —
  mitigación: pin de versión estable (6.x) y adaptador aislado; que un encendido
  erróneo exponga el número real —mitigación: flag de producción default `false`.

## Related Decisions

- [0002](0002-postgresql-as-queue-and-bus.md) — los comandos de canal pasan por la cola.
- [0005-versioned-encryption.md](0005-versioned-encryption.md) — las sesiones y tokens de canal se guardan cifrados.
- [0006](0006-data-classification-and-retention.md) — la sesión de Baileys no contiene datos de negocio, se borra desde el panel.
