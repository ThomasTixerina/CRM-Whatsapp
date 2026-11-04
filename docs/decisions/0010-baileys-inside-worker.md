# 0010 — Baileys dentro del worker con puente de emisor

**Date:** 2026-11-02
**Status:** Accepted
**Deciders:** Dr. Tomás Tijerina, Architect Agent
**Proposal:** [0001 — Atiende](../proposals/0001-atiende-asistente-whatsapp.md)

## Context

La Fase 4B enciende el canal de pruebas de Baileys (ADR-0001). Un socket de
WhatsApp Web debe ser único por instalación y vivir en un proceso con vida
larga; además, los `AgentJob` OUTBOUND se ejecutan en el worker, que ya es
único gracias al advisory lock (ADR-0002). Había que decidir dónde abrir el
socket y cómo llega el texto saliente desde el resto de la aplicación sin
arrastrar la librería al bundle del navegador.

## Options Considered

### Option A — Socket en el proceso web (Next)
- **Summary:** el panel y el webhook abren el socket directamente.
- **Pros:** sin proceso nuevo; el envío de prueba del panel funcionaría.
- **Cons:** Next puede evaluar el módulo varias veces (dev, HMR, workers de
  ruta); dos sockets con la misma sesión se expulsan entre sí; en producción
  el escalado horizontal duplicaría la conexión.

### Option B — Proceso conector aparte con IPC o cola propia
- **Summary:** un tercer proceso abre el socket y reclama sus propios jobs.
- **Pros:** separación limpia; el web podría hablarle por IPC.
- **Cons:** otro ciclo de vida que arrancar, supervisar y documentar; otro
  mecanismo de liderazgo; duplica la cola o exige un protocolo de IPC.

### Option C — Socket dentro del worker (elegido)
- **Summary:** el worker líder abre el socket cuando el canal está activo y
  registra un emisor que `outbound.ts` usa a través de un puente.
- **Pros:** un solo socket por instalación sin mecanismo nuevo; los jobs ya
  viven ahí y heredan reintentos, backoff y failover; la sesión cifrada en
  disco permite que el siguiente líder retome el canal.
- **Cons:** el proceso web no puede enviar por el socket; la prueba del panel
  se sustituye por un mensaje entrante real; el estado del canal depende del
  worker.

## Decision

El conector de Baileys arranca dentro del worker cuando
`WHATSAPP_BAILEYS_ENABLED="true"` y `ENCRYPTION_KEY` está configurada. El
socket se abre con la sesión cifrada (ADR-0005) y la ingesta entrante usa el
mismo `ingestInboundMessage` que YCloud.

`outbound.ts` no importa Baileys: envía a través de `baileys-bridge.ts`, un
registro en `globalThis` que el worker llena al conectar y vacía al caer. Sin
emisor registrado, el job vuelve a la cola como reintentable.

El estado de conexión se publica en `.baileys/status.json` (escritura atómica)
y el panel lo lee con un endpoint solo para ADMIN. El QR se muestra en la
terminal del worker y en Canales. La sesión se borra únicamente desde el panel
(ADR-0006).

## Rationale

El worker ya es el único proceso con garantía de exclusividad y el único que
ejecuta la entrega saliente. Poner ahí el socket elimina IPC, un proceso extra
y una segunda fuente de verdad sobre qué worker manda. El puente mantiene la
librería fuera del bundle web y deja `outbound.ts` testeable sin Baileys.

## Consequences

- **Positive:** un socket por instalación; el failover del worker reutiliza la
  sesión cifrada; la entrega conserva la cola y sus reintentos; el panel no
  necesita credenciales de WhatsApp.
- **Negative / trade-offs:** el envío de prueba del panel se desactiva con
  Baileys (la prueba es escribir al número conectado); el conector no expone
  un control remoto para reiniciarse; no hay confirmaciones de entrega
  (`messages.update`) todavía, así que un mensaje queda en `SENT`.
- **Risks:** bloqueo del número — mitigación: chip desechable, flag apagado por
  defecto y aviso permanente; cambios de protocolo — mitigación: versión
  pineada 6.7.24 y adaptador aislado; JIDs LID sin teléfono — mitigación: se
  descartan y se registran en el log en vez de crear un contacto falso.

## Related Decisions

- [0001](0001-whatsapp-dual-provider.md) — canal dual y capacidades.
- [0002](0002-postgresql-as-queue-and-bus.md) — el worker líder consume la cola.
- [0005](0005-versioned-encryption.md) — la sesión del canal se guarda cifrada.
- [0006](0006-data-classification-and-retention.md) — borrado de la sesión desde el panel.
