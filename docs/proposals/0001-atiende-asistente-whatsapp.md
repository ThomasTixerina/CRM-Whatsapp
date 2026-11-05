# 0001 — Atiende: asistente de atención con canal dual de WhatsApp

**Date:** 2026-10-27
**Status:** Accepted
**Author:** Architect Agent
**Related ADRs:** [0001](../decisions/0001-whatsapp-dual-provider.md) · [0002](../decisions/0002-postgresql-as-queue-and-bus.md) · [0003](../decisions/0003-own-opaque-scrypt-sessions.md) · [0004](../decisions/0004-two-step-appointments.md) · [0005](../decisions/0005-versioned-encryption.md) · [0006](../decisions/0006-data-classification-and-retention.md) · [0007](../decisions/0007-daily-backup-and-external-health-alert.md) · [0008](../decisions/0008-agency-admin-via-seed.md)

---

## Problem Statement

Una agencia instala por cliente un asistente de IA que atiende por WhatsApp y
chat web, agenda en Google Calendar y pasa a una persona cuando hace falta. El
encargo original fijaba Baileys (no oficial) como único transporte; la decisión
final fue YCloud (BSP oficial de Meta) con Baileys conservado como canal de
pruebas. Sin una interfaz común de proveedor, ese requisito duplica el producto
o deja el canal de pruebas fuera del código central.

Además, el plan tal como estaba tenía doce huecos que producen fallos reales en
producción: doble envío con dos workers, citas duplicadas por reintento en
Calendar, ventana de 24 h calculada mal, huecos falsos al ofertar agenda,
handoff que no detecta urgencias, borrado a medias, tokens irrecuperables al
rotar la clave de cifrado, contactos duplicados entre canales, recordatorios
perdidos si el worker estaba caído, ausencia de estrategia de pruebas, datos de
salud sin clasificación y superficie de inyección de prompt sin tratar.

Todo debe correr en local sin Docker y en producción desde un único
`docker-compose.yml` detrás del Traefik de Hostinger, sin puertos publicados.

---

## Proposed Solution

Una aplicación, dos procesos, una base de datos como fuente de verdad y cola de
trabajo. El canal de WhatsApp vive detrás de una interfaz `WhatsAppProvider` con
capacidades declaradas; el panel se adapta automáticamente a lo que el proveedor
activo permite.

### Modelo de procesos

| Proceso | Responsabilidad |
|---|---|
| `web` | Panel en Next.js, API, OAuth de Google, widget de chat, SSE, `/demo`, receptor de webhooks |
| `worker` | Liderazgo por advisory lock, turnos de IA de ambos canales, scheduler, transporte de WhatsApp, envío de recordatorios y resumen diario |

Ambos procesos comparten código en `src/`; el worker se arranca con el mismo
paquete usando una entrada distinta (`npm run worker`).

### Mapa de módulos

```text
src/
  app/          rutas del panel, /login, /demo, /embed, /widget.js, api/*
  server/
    db/         cliente Prisma, migraciones, seed idempotente
    auth/       sesiones opacas en base, scrypt, cookies, matriz de permisos
    crypto/     AES-256-GCM versionado (v1:iv:tag:payload)
    config/     config tipada con Zod, toda variable en un solo punto
    agent/      cola, ejecutor de turnos, orquestación de herramientas
    tools/      herramientas base + herramientas por integración
    prompt/     composición del prompt, presupuesto de tokens, versión
    channels/   WhatsAppProvider, baileys-provider, ycloud-provider
    integrations/ calendar, gmail, sheets, slack, stripe, webhooks
    realtime/   RealtimeEvent + LISTEN/NOTIFY, SSE del panel
    schedule/   SchedulerTask, ventana de recuperación, deduplicación
    obs/        pino JSON, correlationIds (conversationId, turnId, eventId)
    safety/     modo seguro, límites, evaluación de handoff
  worker/       entrada del proceso worker
worker/         arraigado en src/worker
```

No se permite importación circular entre módulos de `server/`; las
integraciones solo hablan con sus adaptadores externos, nunca entre sí.

### Diagrama 1 — Contexto y despliegue

```mermaid
flowchart LR
    CL["Cliente del negocio"] -- "WhatsApp" --> YC["YCloud API"]
    CL -- "chat web" --> WID["widget.js en la web del negocio"]

    subgraph SRV["Instalación del cliente"]
        subgraph IMG["Misma imagen, dos procesos"]
            WEB["web:3000<br/>panel, API, OAuth, widget, SSE"]
            WK["worker<br/>turnos de IA, scheduler, canal"]
        end
        DB[("PostgreSQL<br/>estado y cola")]
        SES[("Volumen sesión Baileys<br/>solo si está activado")]
        WEB <--> DB
        WK <--> DB
        WK -.-> SES
    end

    YC -- "webhook firmado YCloud-Signature" --> WH["/api/webhooks/ycloud (web)"]
    YC <-. "mensajes" .-> WK
    WID -- "POST anónimo con límites" --> WB["/api/widget (web)"]

    TRF["Traefik (Hostinger)<br/>HTTPS + Let's Encrypt"] --> WEB

    WK -- "chat completions + tools" --> OR["OpenRouter"]
    WK -- "OAuth offline, tokens cifrados" --> G["Google<br/>Calendar · Gmail · Sheets"]
    WEB -- "OAuth consent PKCE" --> G
    WK -- "Incoming webhook / Checkout" --> SL["Slack"]
    WK -- "Checkout" --> ST["Stripe"]
    WK -- "eventos firmados" --> OTH["n8n / Make / Zapier"]

    TEAM["Equipo del negocio"] -- "panel, tomar el control" --> WEB
```

### Diagrama 2 — Ciclo de un turno

```mermaid
sequenceDiagram
    autonumber
    participant C as Cliente
    participant P as Proveedor (YCloud | Baileys)
    participant W as web
    participant DB as PostgreSQL
    participant WK as worker
    participant A as OpenRouter
    participant GC as Google Calendar

    C->>P: mensaje de texto
    P->>W: webhook firmado
    W->>DB: dedupe por messageKey · Message · Contact · Conversation
    W->>DB: lastInboundAt = now() · AgentJob for now + 8 s (debounce)
    W->>DB: RealtimeEvent → SSE al panel
    WK->>DB: FOR UPDATE SKIP LOCKED toma el AgentJob
    WK->>WK: ¿encendido? ¿sin pausa? ¿sin toma de control?
    WK->>DB: AgentTurn RUNNING escribe escribiendo / marca leído
    WK->>A: prompt últimos 20 mensajes + herramientas
    A->>WK: tool call 1..5 (Zod validado)
    WK->>GC: FreeBusy íntegro con agenda local
    GC-->>WK: huecos válidos
    WK->>A: resultado de herramienta
    A->>WK: texto de respuesta o handoff
    WK->>P: envío (respetando ventana de 24 h)
    WK->>DB: Message saliente · ToolCall · Activity · RealtimeEvent
```

### Diagrama 3 — Entidades principales

```mermaid
erDiagram
    BUSINESS ||--o{ USER : "equipo"
    USER ||--o{ SESSION : "sesiones"
    BUSINESS ||--o{ SERVICE : "ofrece"
    BUSINESS ||--o{ CONTACT : "atiende"
    CONTACT ||--o{ CONTACT_IDENTITY : "teléfono LID web"
    CONTACT ||--o{ CONVERSATION : "conversaciones"
    CONVERSATION ||--o{ MESSAGE : "mensajes"
    CONVERSATION ||--o{ AGENT_TURN : "turnos"
    AGENT_TURN ||--o{ TOOL_CALL : "herramientas"
    CONVERSATION ||--o{ APPOINTMENT_DRAFT : "propuestas"
    APPOINTMENT_DRAFT ||--o| APPOINTMENT : "confirma en 2 pasos"
    SERVICE ||--o{ APPOINTMENT : "agenda"
    BUSINESS ||--o{ INTEGRATION : "módulos"
    INTEGRATION ||--o{ INTEGRATION_SECRET : "secretos cifrados"
    BUSINESS ||--o{ OAUTH_ACCOUNT : "cuenta Google central"
    BUSINESS ||--o{ CHANNEL : "canales por proveedor"
```

### Diagrama 4 — Máquina de estados de la conversación

```mermaid
stateDiagram-v2
    [*] --> Activa : primer mensaje
    Activa --> Activa : mensaje entrante (refresca ventana 24 h)
    Activa --> NecesitaAtencion : regla de handoff o herramienta
    Activa --> Pausa : interruptor global apagado
    Activa --> Tomada : equipo pulsa Tomar el control
    NecesitaAtencion --> Tomada : el equipo la toma
    NecesitaAtencion --> Activa : devuelta al asistente
    Tomada --> Activa : devuelta al asistente
    Pausa --> Activa : interruptor encendido
    Activa --> [*] : nunca, el historial persiste
```

### Decisiones de diseño capturadas

| # | Decisión | Consecuencia práctica |
|---|---|---|
| 1 | Liderazgo del worker por advisory lock + heartbeat | Solo un worker envía; reinicios no duplican |
| 2 | `iCalUID` determinístico por cita | Reintentos no duplican eventos en Calendar |
| 3 | `lastInboundAt` por conversación | Ventana de 24 h exacta; solo el entrante la refresca |
| 4 | Huecos = FreeBusy y citas locales | Margen, antelación mínima, horizonte 60 días, sin cruce de medianoche |
| 5 | Handoff híbrido | Palabras clave deterministas para urgencia/queja + herramienta del modelo |
| 6 | Borrado con alcance definido | Borra mensajes, contacto, citas; cancela eventos en Calendar; verificado en UI |
| 7 | Cifrado versionado `v1:…` | La rotación de clave re-cifra; registros viejos legibles |
| 8 | E.164 + LID + fusión por teléfono | Un contacto por persona aunque hable por dos canales |
| 9 | Ventana de recuperación 6 h en programadas | Tarea atrasada se ejecuta o pasa a `skipped` con motivo |
| 10 | Vitest + Playwright + CI | lint, test y build en cada fase, no solo al final |
| 11 | Clasificación PII/salud/confidencial | Contenido de mensajes fuera de logs; PII redactada |
| 12 | Contenido externo es dato, no instrucción | Importación web y mensajes no pueden forzar herramientas; escrituras en dos pasos |
| 13 | Backup diario automático | Cron de `pg_dump` al disco del anfitrión, retención de 7 días; el `pg_dump` manual queda como paso previo a cada versión |
| 14 | Alerta externa de salud | `/api/health` expone el heartbeat del worker y un webhook opcional avisa a la agencia si web o worker mueren |
| 15 | Usuario admin de la agencia en el seed | Cada instalación nace con un admin "agencia" para soporte sin pedir credenciales al cliente |

### Roles y permisos

| Capacidad | admin | miembro |
|---|---|---|
| Ver Resumen, Conversaciones, Actividad | sí | sí |
| Usar Probar y Modo seguro | sí | sí |
| Tomar el control / devolver | sí | sí |
| Editar Comportamiento y Conocimiento | sí | no |
| Integraciones, Canales, Ajustes, Usuarios | sí | no |
| Borrado manual de datos | sí | no |
| Encender/apagar asistente | sí | propuesto |

El seed crea además un usuario **admin de la agencia** en cada instalación
(cambio de contraseña forzado en el primer login — ADR 0008).

### Retención técnica (distinta de la retención de datos del usuario)

`RealtimeEvent` se purga a las 72 h, `AgentJob` y entregas de webhook a los 30
días, `Session` expira a los 30 días de inactividad. La retención de conversaciones
y contactos es decisión del negocio con borrado manual, sin borrado automático.

---

## Alternatives Considered

### A — Dos productos (edición YCloud + edición Baileys)
Duplica mantenimiento, pruebas, soporte y documentación. Descartada.

### B — Solo Baileys
Sin coste y sin fricción de Meta, pero una conexión no oficial puede bloquear el
número del cliente. No asumible para producto instalado en terceros. Se conserva
como canal de pruebas.

### C — Solo YCloud, sin adaptador
Oficial pero exige WABA, número, verificación y plantillas para cualquier
prueba; el desarrollo no podría verificarse sin cuentas externas. Descartada
como única vía; adoptada como proveedor por defecto.

### D — Ambos canales activos simultáneos
Obliga a enrutar por número y duplicar deduplicación y bandeja. Descartada:
un proveedor activo por instalación, cambio explícito en Canales.

### E — Cola en Redis
Infraestructura extra por un solo servidor. `FOR UPDATE SKIP LOCKED` +
advisory lock cubre el caso con menos piezas. Descartada en v1.

### F — Auth.js
Estable pero beta en su versión App Router; se opta por sesiones opacas propias
con `scrypt`, con la_cookie HttpOnly, SameSite Lax y rotación de sesión al
cambiar contraseña.

---

## Impact Assessment

| Área | Impacto | Notes |
|---|---|---|
| Database | Nuevo esquema, ~11 entidades en Fase 1 (resto en Fase 2) | Prisma migrate, UTC `timestamptz`, montos en centavos MXN |
| API contract | Nuevo y aditivo | `/api/webhooks/ycloud`, `/api/widget`, `/api/realtime` SSE, OAuth callbacks |
| Frontend | 9 pantallas + 4 públicas | shadcn/ui, sistema de diseño aprobado en Probar primero |
| Tests | Suite nuevo | Vitest de dominio y herramientas; Playwright de login, Probar y Conversaciones; CI con lint+test+build |
| External API | OpenRouter, YCloud, Google x3, Slack, Stripe | Reintentos y rate limit por módulo; < 5 tool calls por turno |
| Infrastructure | Solo artefactos (Fase 6) | Una imagen, `docker-compose.yml` único, red `traefik-proxy`, sin puertos publicados |
| Observability | pino JSON + correlationIds | `conversationId`, `turnId`, `eventId`; `Activity` como superficie legible para humanos |
| Security / Compliance | PII + datos de salud | AES-256-GCM v1, SSRF bloqueado en importación y webhooks, límites de uso, aviso privacidad por URL |

---

## Open Questions

Ninguna de diseño. La **verificación** sí está bloqueada por credenciales
externas, documentadas como dependencia y no como diseño: `OPENROUTER_API_KEY`,
cliente OAuth de Google, webhook de Slack, clave restringida de Stripe, WABA +
número YCloud, un chip desechable para Baileys y el webhook del canal de
alertas de salud (opcional).

---

## Infrastructure Addendum

### Resources
- Producción (Fase 6): contenedor `web`, contenedor `worker` (misma imagen),
  `postgres` con volumen, volumen opcional `whatsapp-session`, red externa
  `traefik-proxy`, HTTPS por Traefik del anfitrión. Sin puertos publicados.
- Backup: cron diario de `pg_dump` al disco del anfitrión con retención de
  7 días (ADR 0007).
- Local: sin recursos permanentes; Postgres de `@prisma/dev` o contenedor si
  Docker existe; túnel opt-in `cloudflared` para webhooks de YCloud.

### Cost Estimate
- VPS pequeño: < $15/mes.
- OpenRouter: ~$0.003 por turno con Haiku (20k in / 2k out); ~$15/mes por
  1,000 conversaciones de 5 turnos.
- Mensajería Meta vía YCloud: $20–60/mes por 1,000 conversaciones utility;
  el riesgo de uso realista son plantillas de marketing, fuera de alcance en v1.

### Failure Modes & Blast Radius
- Worker caído: la cola se acumula; nada se envía; el panel lo anuncia por
  `WorkerHeartbeat` y el webhook externo de salud avisa a la agencia
  (ADR 0007). Aislado por instalación (mono-negocio).
- DB caída: web y worker degradados; sin pérdida de mensajes ya aceptados.
- Google fuera: huecos no ofertables; asistente lo dice y ofrece recado.
- OpenRouter fuera: reintento con modelo por defecto; si falla, la conversación
  pasa a `NecesitaAtencion`.
- YCloud fuera: envíos en cola con backoff exponencial.

### Identity & Access
- Sin IAM en la nube; principal único = API keys en variables de entorno.
- Roles `admin` / `miembro` según matriz de arriba; sesiones opacas con hash.
- El seed crea un usuario admin de la agencia en cada instalación (ADR 0008).
- Ningún permiso comodín; cada ruta valida rol explícito.

### State & Locking
- Estado en PostgreSQL del propio compose; sin backend remoto.
- Locking: advisory lock de worker + `FOR UPDATE SKIP LOCKED` en `AgentJob`
  + locks de renovación de token de Google.

### Rollback Plan
- Volver a la etiqueta de imagen anterior del compose (web y worker).
- `pg_dump` documentado antes de cada cambio de versión (operación manual).
- Migraciones reversibles donde lo permita Prisma; los datos sobreviven por
  volumen independiente. La sesión de Baileys se borra solo desde el panel.

---

## Acceptance Criteria

- `npm run dev` levanta base, migraciones, seed condicional, web en :3000 y
  worker con un solo comando; sin Docker usa `@prisma/dev`.
- Día de sesión con `ADMIN_EMAIL`/`ADMIN_PASSWORD`; 5 intentos fallidos en 15
  min bloquean la IP; el primer arranque sin seed deja negocio editable.
- Abrir dos procesos worker deja exactamente un líder (advisory lock) y ningún
  `AgentJob` se procesa dos veces.
- Un mensaje entrante repetido con el mismo `messageKey` genera un solo
  `Message` y un solo turno.
- Enviar por API cuando `lastInboundAt` supera 24 h devuelve estado de ventana
  cerrada y ofrece plantilla aprobada; nunca envía libre.
- Ningún `Appointment` existe sin `AppointmentDraft` confirmado con token
  vigente; el token caduca a los 12 h.
- Reintentar la creación de una cita produce el mismo `iCalUID` y un solo evento
  en Calendar.
- Los huecos ofertados respetan margen entre citas, antelación mínima,
  horizonte de 60 días, horario por intervalos y calendario de FreeBusy.
- El mensaje del cliente con término de urgencia configurado marca
  `NecesitaAtencion` y silencia al asistente sin esperar al modelo.
- Modo seguro: ninguna escritura toca proveedores externos; todo queda como
  evento simulado en `Activity`.
- Los tokens guardados cumplen `^v1:`; ninguna respuesta HTTP los devuelve;
  los logs no contienen contenido de mensajes.
- El widget desde un dominio no listado responde 403; mensajes limitados por
  sesión e IP.
- El recordatorio vencido más de 6 h se registra como `skipped` con motivo.
- Sexta llamada a herramientas en un turno se rechaza y el modelo responde sin
  herramientas.
- `Probar` muestra el prompt exacto compuesto, de solo lectura.
- `/demo` responde 404 salvo `DEMO_MODE=true`.
- Borrar un contacto borra sus mensajes, conversaciones, citas y cancela los
  eventos de Calendar asociados dejando registro en `Activity`.
- CI corre lint, test y build en cada commit de la fase, en este repositorio,
  sin publicar imágenes hasta que el usuario lo pida.
- Un `pg_dump` diario corre programado con retención de 7 días; restaurar el
  dump más reciente en una instalación limpia funciona.
- `/api/health` responde con el estado del worker y su último heartbeat; al
  detener el worker, el webhook configurado recibe la alerta.
- Cada instalación nueva incluye el usuario admin de la agencia creado por el
  seed, con cambio de contraseña forzado en el primer login.

---

## Estado de implementación

| Fase | Alcance | Estado |
|---|---|---|
| 1 | Núcleo: arranque local, auth propia, modelo de datos, panel base | Cerrada |
| 2 | Motor de conversaciones, chat web, bandeja de Conversaciones | Cerrada |
| 3 | Agenda de dos pasos y Calendar (ADR-0004, ADR-0009) | Cerrada con comentarios |
| 4 | YCloud y entrega real: cola de salida, ventana 24 h, plantillas, recordatorios, Canales | Cerrada con comentarios (2026-11-02) |
| 4B | Canal de pruebas Baileys: socket en el worker, sesión cifrada, QR en panel, borrado de sesión | Implementada en local; pendiente emparejar un chip |
| Cierre 1 | Identidad: membresías por negocio, Google opcional, registro con aprobación, usuarios y permisos (ADR-0011) | Cerrada (2026-11-04) |
| Cierre 2 | Bandeja de conversaciones y handoff humano (propuesta 0002) | Cerrada (ADR-0012, 2026-11-04) |
| Cierre 2B | Simulador real de Probar con aislamiento (propuesta 0003) | Cerrada (ADR-0013, 2026-11-04) |

Verificación de cierre de Fase 4: lint y typecheck limpios, 90 pruebas en 14
archivos, `next build` en verde. Prueba de humo de Canales sobre el servidor
limpio: login, `/resumen`, configuración del canal, validación de E.164 en
guardado y en envío de prueba, estado vacío de entregas; 45 respuestas, ningún
HTTP ≥ 400, ningún error de consola.

Fuera de alcance por decisión de la fase: Baileys, Gmail, Sheets, Slack y Stripe
quedan para 4B/4C. La verificación de un envío real por YCloud queda pendiente
de credenciales y de un destinatario con ventana de 24 h abierta.

### Cierre 1 — identidad y permisos

Implementado:

- `Membership(userId, businessId, role)` con `OWNER`/`ADMIN`/`AGENT`/`VIEWER`;
  `User.role` eliminado y backfill `ADMIN → OWNER`, `MEMBER → AGENT` sobre el
  negocio más antiguo.
- Matriz de capacidades en `src/lib/permissions.ts`; los guards de páginas,
  server actions y rutas usan `requireCapability`, no el rol crudo.
- Registro `REGISTRATION_MODE=invite|approval|open` (por defecto `approval`):
  una sesión sin membresía no ve datos y cae en `/solicitar-acceso`.
- Invitaciones de un solo uso (7 días, hash SHA-256, enlace copiable una vez) y
  solicitudes de acceso con aprobación/rechazo y auditoría en `Activity`.
- Google Identidad opcional con cliente OAuth propio (`GOOGLE_AUTH_*`, scopes
  `openid email profile`) y PKCE/nonce/`email_verified` verificados contra el
  JWKS de Google. La contraseña sigue siendo el respaldo permanente.
- Panel `/ajustes/usuarios`: miembros, cambio de rol, desactivación, reseteo de
  contraseña, invitaciones y solicitudes pendientes.

Verificación: typecheck y lint limpios, 149 pruebas en 19 archivos (38 nuevas:
matriz de permisos, id_token OIDC con JWKS local, expiración y un solo uso de
invitaciones). Migración aplicada en la base de desarrollo y backfill
comprobado (admin del seed como `OWNER` de Clínica Dental Lumen). Prueba manual
en navegador: login con contraseña, cuenta pendiente aislada, aprobación,
agente limitado a Resumen/Conversaciones/Actividad, enlace de invitación de un
solo uso, desactivación con bloqueo de login y alta con contraseña temporal con
cambio obligatorio.

Pendiente: crear los dos clientes OAuth en Google Cloud Console y configurar
`GOOGLE_AUTH_*` para probar el login con Google de extremo a extremo.

### Deuda menor registrada al cierre

1. `formatAppointmentMoment` puede componer `24:00` cuando la cita cae a
   medianoche.
2. El envío de prueba del panel no tiene límite de frecuencia.
3. `yCloudApiKeySource` puede reportar la clave del panel aunque no se pueda
   descifrar.
4. El número de variables de la plantilla de recordatorio no se valida en
   local; YCloud lo rechaza en el envío.
5. El heartbeat del worker no actualiza `startedAt`, así que `/api/health`
   conserva el arranque original tras reiniciar.
6. No hay `favicon.ico`; el navegador registra un 404 al cargar el login.

### Fase 4B — canal de pruebas Baileys

Implementado:

- Conector dentro del worker líder (ADR-0010): socket único, arranque solo con
  `WHATSAPP_BAILEYS_ENABLED="true"` y `ENCRYPTION_KEY`; se detiene al apagar el
  worker y reconecta con backoff. Antes de emparejar reintenta cada 5 s para no
  congelar el QR.
- Sesión cifrada en `.baileys/` con el sobre `v1:` (ADR-0005). Un archivo en
  claro o indescifrable se ignora y obliga a emparejar de nuevo.
- Entrada: `messages.upsert` → `normalizeBaileysInbound` → `ingestInboundMessage`,
  con deduplicación por `messageKey`. Se descartan ecos (`fromMe`), grupos,
  estados, canales y JIDs LID sin teléfono real (`senderPn`). El teléfono debe
  caer en el rango E.164 (8–15 dígitos) para no crear contactos inatendibles.
- Salida: `outbound.ts` despacha por `activeProviderId()` a través de
  `baileys-bridge.ts`; sin ventana de 24 h, sin plantillas y solo texto. Si el
  socket no está conectado, el job vuelve a la cola.
- Panel: banner de canal de pruebas, tarjeta con estado en vivo, QR (terminal y
  panel, TTL 120 s, solo ADMIN), aviso de riesgo de bloqueo y borrado de la
  sesión local desde el panel (ADR-0006).
- Guardas de proveedor único: el webhook de YCloud responde 200 `provider
  inactive` y el envío de prueba del panel se rechaza con Baileys activo.
- `scripts/dev.mjs` ahora quita comillas del `.env` como hace Next; sin eso el
  worker leía `"true"` y nunca encendía el conector.

Verificación: lint y typecheck limpios, 111 pruebas en 16 archivos, `next build`
en verde. Prueba de humo del panel: `/canales` muestra el estado `qr`, el
endpoint devuelve el PNG (320×320) y el navegador lo renderiza sin errores de
consola ni HTTP ≥ 400. El borrado de sesión desde el panel responde con el toast
y el worker genera un QR nuevo.

Pendiente y deuda:

1. Emparejar un número real exige un chip o eSIM con SMS/voz; no se ha
   vinculado ninguno. Un eSIM de datos (Airalo, Holafly) no sirve. Por eso
   `WHATSAPP_BAILEYS_ENABLED` queda en `false` y se enciende solo para la
   sesión de emparejamiento.
2. No hay confirmaciones de entrega/lectura (`messages.update`): el mensaje
   queda en `SENT`.
3. Tras `logged_out` o un error de arranque, borrar la sesión desde el panel no
   reinicia el conector; hay que reiniciar el worker.
4. Un mensaje direccionado por LID sin `senderPn` se ignora (con aviso en el
   log); no hay fallback por teléfono.
5. `npm audit` reporta 21 avisos (2 low, 19 moderate) en dependencias de
   Baileys; no hay high ni critical.
6. La versión queda pineada en `baileys@6.7.24`; la 7.x sigue en RC y añade un
   binario nativo.
