import { Globe, KeyRound, MessageCircle, Radio, Send, Webhook } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { appUrl } from "@/lib/app-url";
import { prisma } from "@/lib/db";
import { fmtDate } from "@/lib/format";
import { hasCapability } from "@/lib/permissions";
import { requireCapability } from "@/server/auth";
import { requireBusiness } from "@/server/business";
import { activeProviderId } from "@/server/channels/provider";
import { readBaileysStatus } from "@/server/channels/baileys-status";
import { yCloudApiKeySource } from "@/server/channels/outbound";
import { saveWhatsAppChannelAction, sendTestWhatsAppAction } from "@/server/actions/channels";
import type { MessageDeliveryStatus } from "@/generated/prisma/client";
import { BaileysCard } from "./baileys-card";

export const dynamic = "force-dynamic";

const selectCls =
  "border-input bg-background h-9 w-full rounded-lg border px-3 text-sm focus-visible:ring-ring/50 focus-visible:ring-3 outline-none";

const DELIVERY_LABEL: Record<MessageDeliveryStatus, string> = {
  PENDING: "Pendiente",
  SENT: "Enviado",
  FAILED: "Falló",
  SKIPPED: "Omitido",
};

const DELIVERY_VARIANT: Record<
  MessageDeliveryStatus,
  "default" | "secondary" | "destructive" | "outline"
> = {
  PENDING: "outline",
  SENT: "secondary",
  FAILED: "destructive",
  SKIPPED: "outline",
};

export default async function CanalesPage() {
  const user = await requireCapability("config:view");
  const business = await requireBusiness();
  const canWrite = hasCapability(user.role, "channels:write");
  const keySource = await yCloudApiKeySource(business.id);
  const webhookUrl = appUrl("/api/webhooks/ycloud").toString();

  const recent = await prisma.message.findMany({
    where: {
      deliveryStatus: { not: null },
      conversation: { businessId: business.id },
    },
    orderBy: { createdAt: "desc" },
    take: 8,
    include: {
      conversation: { select: { contact: { select: { name: true, phone: true } } } },
    },
  });

  const configured = Boolean(business.whatsappNumber && keySource);
  const hasNumber = business.whatsappNumber.trim().length > 0;

  // Un solo proveedor activo por instalación (ADR-0001). El panel muestra el
  // estado real del que esté encendido y marca el otro como inactivo.
  const isBaileys = activeProviderId() === "baileys";
  const baileysStatus = isBaileys ? await readBaileysStatus() : null;
  const baileysInitial = {
    state: baileysStatus?.state ?? "disconnected",
    detail: baileysStatus?.detail ?? (isBaileys ? "Esperando al worker…" : null),
    updatedAt: baileysStatus?.updatedAt ?? null,
    qrDataUrl: null,
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Canales</h1>
          <p className="page-sub">
            Por dónde entra y sale el asistente. Todos los chats terminan en la misma bandeja de
            Conversaciones.
          </p>
        </div>
        <Badge variant={configured || isBaileys ? "secondary" : "outline"}>
          {isBaileys
            ? "Canal activo: Baileys"
            : configured
              ? "WhatsApp configurado"
              : "WhatsApp sin configurar"}
        </Badge>
      </header>

      {isBaileys ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Esta instalación usa el canal de pruebas <strong>Baileys</strong>. El canal oficial de
          YCloud está desactivado y su webhook no ingesta mensajes.
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
                <MessageCircle className="h-5 w-5" />
              </div>
              <Badge variant={configured && !isBaileys ? "secondary" : "outline"}>
                {isBaileys ? "Inactivo" : configured ? "Conectado" : "Falta configurar"}
              </Badge>
            </div>
            <CardTitle className="mt-2 text-base">WhatsApp oficial (YCloud)</CardTitle>
            <CardDescription>
              El canal principal y de producción. Configura el número dedicado, la API key y la
              plantilla de recordatorio aprobada por Meta.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {canWrite ? (
              <ActionForm action={saveWhatsAppChannelAction} submitLabel="Guardar canal">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="whatsappNumber">Número del negocio (E.164)</Label>
                    <Input
                      id="whatsappNumber"
                      name="whatsappNumber"
                      defaultValue={business.whatsappNumber}
                      placeholder="+5215512345678"
                      inputMode="tel"
                    />
                    <p className="text-muted-foreground text-xs">
                      El número conectado en YCloud; es el remitente de cada mensaje.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="apiKey">API key de YCloud</Label>
                    <Input
                      id="apiKey"
                      name="apiKey"
                      type="password"
                      autoComplete="off"
                      placeholder={
                        keySource === "panel"
                          ? "Guardada; escribe otra para reemplazarla"
                          : keySource === "env"
                            ? "Se usa YCLOUD_API_KEY del entorno"
                            : "Pega la API key"
                      }
                    />
                    <label className="text-muted-foreground flex items-center gap-2 text-xs">
                      <input type="checkbox" name="clearApiKey" className="h-4 w-4" />
                      Quitar la API key guardada en el panel
                    </label>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="reminderTemplate">Plantilla de recordatorio</Label>
                    <Input
                      id="reminderTemplate"
                      name="reminderTemplate"
                      defaultValue={business.reminderTemplate}
                      placeholder="recordatorio_cita"
                    />
                    <p className="text-muted-foreground text-xs">
                      Nombre de la plantilla aprobada. Debe tener 3 variables de cuerpo: nombre,
                      fecha y hora, servicio.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="reminderTemplateLanguage">Idioma de la plantilla</Label>
                    <select
                      id="reminderTemplateLanguage"
                      name="reminderTemplateLanguage"
                      defaultValue={business.reminderTemplateLanguage}
                      className={selectCls}
                    >
                      <option value="es_MX">Español (México)</option>
                      <option value="es_ES">Español (España)</option>
                      <option value="es">Español</option>
                      <option value="en_US">Inglés (EE. UU.)</option>
                      <option value="en">Inglés</option>
                    </select>
                    <p className="text-muted-foreground text-xs">
                      Debe coincidir exactamente con el idioma aprobado en YCloud.
                    </p>
                  </div>
                </div>
              </ActionForm>
            ) : (
              <div className="text-muted-foreground space-y-2 text-sm">
                <p>
                  Número: {business.whatsappNumber || "sin configurar"} · API key:{" "}
                  {keySource ? "configurada" : "sin configurar"}
                </p>
                <p>Solo el administrador de la agencia puede cambiar el canal.</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
              <Webhook className="h-5 w-5" />
            </div>
            <CardTitle className="mt-2 text-base">Webhook entrante</CardTitle>
            <CardDescription>
              YCloud entrega aquí los mensajes de clientes y los estados de entrega.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <p className="text-muted-foreground text-xs font-medium uppercase">URL</p>
              <code className="bg-muted mt-1 block break-all rounded-md px-2 py-1.5 text-xs">
                {webhookUrl}
              </code>
            </div>
            <div className="text-muted-foreground space-y-1 text-xs">
              <p className="flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5" />
                Firma: variable <code>YCLOUD_WEBHOOK_SECRET</code> del entorno.
              </p>
              <p>Eventos: mensajes entrantes y estados de entrega.</p>
              <p>El webhook exige HTTPS público en producción.</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
              <Send className="h-5 w-5" />
            </div>
            <CardTitle className="mt-2 text-base">Enviar prueba</CardTitle>
            <CardDescription>
              {isBaileys
                ? "Con Baileys se prueba escribiendo al número conectado desde otro teléfono."
                : "Comprueba el canal con un mensaje real. Fuera de la ventana de 24 h usa la plantilla configurada."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {canWrite && !isBaileys ? (
              <ActionForm
                action={sendTestWhatsAppAction}
                submitLabel="Enviar prueba"
                pendingLabel="Enviando…"
                variant="outline"
              >
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="to">Destinatario (E.164)</Label>
                    <Input
                      id="to"
                      name="to"
                      placeholder="+5215512345678"
                      inputMode="tel"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="text">Mensaje (si la ventana está abierta)</Label>
                    <Input
                      id="text"
                      name="text"
                      placeholder="Prueba de Atiende: canal conectado."
                    />
                  </div>
                </div>
              </ActionForm>
            ) : (
              <p className="text-muted-foreground text-xs">
                {isBaileys
                  ? "Escribe al número conectado desde tu teléfono: el asistente responde por ese canal."
                  : "Solo el administrador puede enviar pruebas."}
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
              <Globe className="h-5 w-5" />
            </div>
            <div className="flex items-center justify-between">
              <CardTitle className="mt-2 text-base">Chat web</CardTitle>
              <Badge variant="outline">Fase 2</Badge>
            </div>
            <CardDescription>
              La burbuja del sitio y la página de prueba usan el mismo asistente, sin WhatsApp.
            </CardDescription>
          </CardHeader>
          <CardContent className="text-muted-foreground space-y-1.5 text-sm">
            <p>Widget de una línea para pegar en la web.</p>
            <p>Ventana de prueba con el dominio del negocio.</p>
            <p>Las respuestas se entregan por SSE, no por YCloud.</p>
          </CardContent>
        </Card>

        {isBaileys ? (
          <BaileysCard initial={baileysInitial} />
        ) : (
          <Card>
            <CardHeader>
              <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
                <Radio className="h-5 w-5" />
              </div>
              <div className="flex items-center justify-between">
                <CardTitle className="mt-2 text-base">WhatsApp de pruebas (chip)</CardTitle>
                <Badge variant="outline">Fase 4B</Badge>
              </div>
              <CardDescription>
                Canal no oficial con un chip desechable, solo para desarrollo. Esta instalación
                trabaja únicamente con YCloud.
              </CardDescription>
            </CardHeader>
            <CardContent className="text-muted-foreground space-y-1.5 text-sm">
              <p>Un solo proveedor activo por instalación.</p>
              <p>
                Se activa con <code>WHATSAPP_BAILEYS_ENABLED=true</code> y requiere{" "}
                <code>ENCRYPTION_KEY</code>.
              </p>
              <p>Nunca en producción: riesgo de bloqueo del número.</p>
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Últimas entregas</CardTitle>
          <CardDescription>
            Los mensajes salientes recientes y su estado en YCloud. Un mensaje omitido no salió del
            sistema.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Todavía no hay entregas. Cuando el asistente responda por WhatsApp o se envíe un
              recordatorio, aparecerán aquí.
            </p>
          ) : (
            <div className="space-y-3">
              {recent.map((message) => (
                <div
                  key={message.id}
                  className="flex flex-wrap items-start justify-between gap-3 border-b pb-3 last:border-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{message.content}</p>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {message.conversation.contact?.name ||
                        message.conversation.contact?.phone ||
                        "Contacto"}{" "}
                      · {fmtDate(message.createdAt)}
                      {message.templateName ? ` · plantilla ${message.templateName}` : ""}
                    </p>
                    {message.sendError ? (
                      <p className="text-destructive mt-1 text-xs">{message.sendError}</p>
                    ) : null}
                  </div>
                  <Badge variant={DELIVERY_VARIANT[message.deliveryStatus ?? "PENDING"]}>
                    {DELIVERY_LABEL[message.deliveryStatus ?? "PENDING"]}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {!hasNumber ? (
        <p className="text-muted-foreground text-xs">
          Sin número configurado, el asistente puede conversar por chat web pero no responderá por
          WhatsApp.
        </p>
      ) : null}
    </div>
  );
}
