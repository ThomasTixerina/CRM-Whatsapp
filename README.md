# Atiende — tu recepcionista con IA para WhatsApp

**Atiende** es un panel para montar tu propio asistente de IA que contesta WhatsApp y el chat de tu sitio, **agenda citas en tu calendario**, responde con la **información de tu clínica** y **pasa el chat a una persona** cuando hace falta.

Instalado por ti en tu propio servidor o computadora. Sin plataformas de terceros cobrando por paciente. **El software es gratis para tu clínica** (ver [Licencia](#licencia)).

> Pensado para clínicas dentales, pero sirve para cualquier negocio local con citas.

![Resumen](docs/capturas/01-resumen.png)

---

## ¿Qué hace?

| | |
|---|---|
| 💬 **Contesta solo** | Por WhatsApp (API oficial vía YCloud) y por el chat web de tu sitio. Respondes con tu información: servicios, precios, horarios, promociones, ubicación. |
| 📅 **Agenda citas** | Propone horarios libres de tu agenda y confirma la cita en dos pasos (el paciente elige y confirma). Sincroniza con Google Calendar. |
| 🙋 **Pasa a un humano** | Si el paciente pregunta algo delicado, se enoja o lo pide, el asistente se aparta y te avisa en la bandeja para que sigas tú. |
| 🧠 **A tu manera** | Editas su tono, sus reglas, lo que sabe y lo que NO debe decir, desde el panel. |
| 🔎 **Probador** | Hablas con el asistente en un simulador antes de conectarlo a WhatsApp real, sin tocar pacientes. |
| 🔐 **Con resguardo** | Todo se guarda en tu base de datos, con cifrado de credenciales, sesiones propias y registro de actividad. |

![Probar](docs/capturas/07-probar.png)
![Conversaciones](docs/capturas/02-conversaciones.png)

---

## Antes de empezar: qué necesitas

| Requisito | Para qué |
|---|---|
| **Node.js 22 o superior** | correr la app |
| **Una llave de OpenRouter** (o de otro proveedor compatible OpenAI) | el "cerebro" del asistente. Tiene créditos gratuitos al registrarte: https://openrouter.ai |
| **Cuenta de YCloud** (opcional, para WhatsApp real) | es un proveedor oficial de WhatsApp Business API (BSP de Meta) |
| **Google Cloud** (opcional) | para conectar tu Google Calendar |
| **Un dominio con HTTPS** (opcional, para producción) | para que YCloud pueda mandar los mensajes a tu webhook |

Para probarlo en tu computadora **no necesitas nada de eso**, ni tarjeta, ni Docker.

---

## Prueba rápido en tu computadora (5 minutos)

```bash
# 1. Clona el repo
git clone https://github.com/ThomasTixerina/CRM-Whatsapp.git atiende
cd atiende

# 2. Instala dependencias
npm ci

# 3. Crea tu configuración
cp .env.example .env
```

Edita `.env` y llena **solo** esto:

```env
ENCRYPTION_KEY="<genera una con el comando de abajo>"
OPENROUTER_API_KEY="sk-or-v1-...tu-llave..."
ADMIN_EMAIL="admin@atiende.local"
ADMIN_PASSWORD="la-contraseña-que-tú-quieras"
SEED_DEMO="true"        # carga una clínica de ejemplo para que veas todo funcionando
```

Para generar la `ENCRYPTION_KEY`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

```bash
# 4. Arranca todo (base de datos local + panel + asistente)
npm run dev
```

Abre **http://localhost:3000**, entra con el correo y contraseña que pusiste y ve a **Probar**: te va a contestar la asistente de la clínica de ejemplo.

> **¿Puerto 3000 ocupado?** Cambia `PORT=3010` y `APP_URL=http://localhost:3010` en `.env` y vuelve a correr `npm run dev`.
>
> **¿No tienes llave de OpenRouter todavía?** Crea una cuenta gratis y genera una llave en https://openrouter.ai/keys. Sin llave, el panel funciona pero el asistente no contesta.

### ¿Quieres verlo sin instalar nada?

Corre `npm run dev` y entra a **http://localhost:3000/demo** — una demo pública del asistente con la clínica de ejemplo (no toca nada tuyo).

---

## Conectar tu WhatsApp de verdad (YCloud)

Necesitas un **número dedicado** a tu clínica (no uses tu número personal), una cuenta de YCloud y un dominio con HTTPS.

### 1. En YCloud

1. Crea tu cuenta en https://www.ycloud.com y vincula tu cuenta de **Meta Business** (WhatsApp Business Account).
2. Registra tu **número de WhatsApp** (te va a pedir verificación por SMS o llamada). Si ya tenías un número en la app **WhatsApp Business** del celular, puedes conectar la API sin sacarlo del teléfono — es el modo **coexistencia** (ver abajo).
3. En YCloud, configura el **webhook** apuntando a:
   `https://TU-DOMINIO/api/webhooks/ycloud`
   Copia el **secreto de firma** del webhook que te muestre YCloud.
4. Copia tu **API Key** de YCloud.

### 2. En Atiende

1. Entra al panel → **Canales**.
2. Pega tu **número de la clínica** (formato internacional, ej. `+5218112345678`), tu **API Key** de YCloud y guarda.
3. En el `.env` de tu servidor pon `YCLOUD_WEBHOOK_SECRET=<el secreto de firma de YCloud>` y reinicia.
4. En **Canales** hay un botón para **enviarte un mensaje de prueba**. Si te llega, ya quedó.
5. Opcional: si quieres recordatorios de cita proactivos (fuera de la ventana de 24 h), crea en YCloud una **plantilla aprobada** y pon su nombre y idioma en Canales. Ej. `recordatorio_cita` / `es_MX`.

### Coexistencia: usar tu app de WhatsApp Business y la IA a la vez

Meta permite conectar el número que ya usas en la app **WhatsApp Business** a la API sin quitarlo del celular (*coexistencia*):

- Necesitas **WhatsApp Business 2.24.17 o superior** en el teléfono.
- Se activa desde YCloud (no dentro de la app ni en Atiende): es un flujo de registro con código QR.
- Al conectar se **sincronizan** tus contactos y hasta **180 días** de chats 1:1 (tienes 24 h para completar la sincronización).
- Se **desactivan** en los chats 1:1: mensajes temporales, de una vista, ubicación en tiempo real y listas de difusión (solo lectura). Los grupos y las llamadas siguen en el celular pero **no** los atiende la API.
- Los mensajes escritos desde la app siguen **gratis**; los que salen por la API se cobran según las tarifas de Meta.
- Abre la app del celular de vez en cuando: si el teléfono principal pasa **~14 días sin actividad**, Meta desconecta la coexistencia.

---

## Ponerlo en internet (producción)

### Opción A — Docker (recomendado para un VPS)

```bash
cp .env.example .env   # llena ENCRYPTION_KEY, OPENROUTER_API_KEY, ADMIN_EMAIL, ADMIN_PASSWORD, APP_URL
docker compose up -d --build
```

Eso levanta PostgreSQL + el panel (puerto 3000) + el worker del asistente. Ponlo detrás de **Traefik/Caddy/Nginx** con HTTPS para tu dominio. En producción recuerda:

- `APP_URL="https://tu-dominio.com"` (para que el link del webhook sea correcto)
- `NODE_ENV=production` (ya lo pone el compose)
- Un respaldo de la base de datos (`pg_dump` diario)

### Opción B — Railway

El repo trae `Dockerfile` y `railway.json`: puedes conectarlo a Railway, agregar su PostgreSQL y copiar las variables de entorno. Crea dos servicios (mismo repo): uno con `SERVICE_ROLE=web` y otro con `SERVICE_ROLE=worker`.

---

## Variables de entorno

| Variable | ¿Obligatoria? | Qué es |
|---|---|---|
| `ENCRYPTION_KEY` | sí | Cifra la API key de YCloud y los tokens de Google (32 bytes en base64). **Si la pierdes, hay que reconectar integraciones.** |
| `OPENROUTER_API_KEY` | sí (para que el asistente conteste) | La llave del modelo de IA |
| `AI_MODEL` | no | Modelo a usar (por defecto `deepseek/deepseek-v4.1-flash`) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | sí en la 1.ª vez | Crea el administrador. Si no pones contraseña, se genera una temporal. |
| `SEED_DEMO` | no | `true` carga la clínica de ejemplo (Clínica Dental Lumen) |
| `APP_URL` / `PORT` | no | URL y puerto del panel |
| `YCLOUD_API_KEY` / `YCLOUD_WEBHOOK_SECRET` | para WhatsApp real | Respaldo de lo que se configura en el panel; el secreto del webhook solo va aquí |
| `WHATSAPP_BAILEYS_ENABLED` | no (solo pruebas) | Canal alterno no oficial con tu chip. **No lo uses con tu número real** (riesgo de bloqueo). |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI` | opcional | Integración con Google Calendar |
| `GOOGLE_AUTH_CLIENT_ID` / `GOOGLE_AUTH_CLIENT_SECRET` / `GOOGLE_AUTH_REDIRECT_URI` | opcional | "Entrar con Google" al panel |

---

## Cómo está armado

- **Next.js 16** (App Router) + React 19 + Tailwind 4 + shadcn/ui
- **Prisma 7 + PostgreSQL**
- **Dos procesos**: `web` (panel, API, webhooks, widget) y `worker` (turnos de IA, recordatorios, envíos). Ambos en la misma imagen (`SERVICE_ROLE`).
- **Canal WhatsApp** detrás de una interfaz: `YCloudProvider` (oficial) y `BaileysProvider` (solo pruebas).
- **Integraciones**: Google Calendar, Gmail, Google Sheets, Slack, Stripe, webhooks genéricos.
- **Seguridad**: sesiones opacas propias (scrypt), cifrado AES-256-GCM, verificación de firma en webhooks, modo seguro y evaluación de urgencias, protección contra inyección de prompt.
- **Pruebas**: 111 pruebas automatizadas; `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`.

```
src/
  app/        panel, /login, /demo, /api/*, webhooks
  server/     auth, crypto, agent, tools, prompt, channels, integrations,
              realtime, schedule, safety
  worker/     proceso del asistente
prisma/       esquema + migraciones
docs/         decisiones de arquitectura (ADR) y propuestas
```

---

## Seguridad y datos

Atiende guarda conversaciones y datos de tus pacientes **en tu base de datos**. Tú eres el responsable de su tratamiento: publica tu **aviso de privacidad**, pide el consentimiento que aplique y atiende los derechos **ARCO** (el panel trae un módulo de contactos para eso).

No metas en chat datos que no estén permitidos por tu normativa local (por ejemplo, el **expediente clínico** completo). WhatsApp es un canal de atención, no un expediente.

---

## Estado del proyecto

- ✅ Panel completo: resumen, comportamiento, conocimiento, conversaciones con bandeja y paso a humano, agenda, contactos (ARCO), canales, integraciones, probador, actividad, usuarios.
- ✅ Canal oficial YCloud (webhook firmado, ventana de 24 h, plantillas, recordatorios).
- ✅ Simulador interno y `/demo` pública.
- 🚧 Pendiente: más tipos de mensaje entrante (imágenes/notas de voz), cobro en línea, app móvil.
- 🚧 El canal Baileys es **solo para pruebas** (con un chip desechable).

---

## Licencia

**Gratis para tu clínica, sin reventa.** Puedes usarlo y modificarlo gratis en tu negocio; puedes instalarlo para tus clientes cobrando tu servicio, pero **no puedes venderlo ni ofrecerlo como SaaS propio**. Lee el texto completo en [LICENSE.md](LICENSE.md).

---

## Contacto

**Dr. Tomás Tijerina** · https://www.drtomastijerina.com · WhatsApp +52 81 4711 0021
