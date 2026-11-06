import { CalendarCheck2, CreditCard, Mail, Table } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { prisma } from "@/lib/db";
import { hasCapability } from "@/lib/permissions";
import { requireCapability } from "@/server/auth";
import { requireBusiness } from "@/server/business";
import {
  hasCalendarScopes,
  hasGmailSendScope,
  isGoogleConfigured,
} from "@/server/integrations/google/oauth";
import {
  GMAIL_EVENT_LABEL,
  GMAIL_EVENT_TYPES,
  isAppointmentEventType,
} from "@/server/integrations/events";
import {
  saveGmailSettingsAction,
  sendTestEmailAction,
} from "@/server/actions/integrations";
import type { IntegrationDeliveryStatus } from "@/generated/prisma/client";

export const dynamic = "force-dynamic";

const upcoming = [
  {
    icon: Table,
    name: "Google Sheets",
    desc: "Registrar leads y citas en una hoja para reportes del negocio.",
  },
  {
    icon: CreditCard,
    name: "Stripe",
    desc: "Cobro de depósitos o anticipos de citas dentro del chat.",
  },
];

const DELIVERY_LABEL: Record<IntegrationDeliveryStatus, string> = {
  PENDING: "Pendiente",
  PROCESSING: "Enviando",
  DELIVERED: "Entregado",
  FAILED: "Falló",
  SKIPPED: "Omitido",
};

function deliveryVariant(
  status: IntegrationDeliveryStatus,
): "secondary" | "destructive" | "outline" {
  if (status === "DELIVERED") return "secondary";
  if (status === "FAILED") return "destructive";
  return "outline";
}

function shortError(value: string | null): string {
  if (!value) return "";
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > 90 ? `${clean.slice(0, 89)}…` : clean;
}

function fmt(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat("es-MX", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: timezone,
  }).format(date);
}

export default async function IntegracionesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const params = await searchParams;
  const user = await requireCapability("config:view");
  const business = await requireBusiness();
  const account = await prisma.oauthAccount.findUnique({
    where: { businessId: business.id },
  });
  const googleConfigured = isGoogleConfigured();
  const canWrite = hasCapability(user.role, "integrations:write");
  const calendarReady = Boolean(account && hasCalendarScopes(account.scope));
  const gmailReady = Boolean(account && hasGmailSendScope(account.scope));

  const recentDeliveries = await prisma.integrationDelivery.findMany({
    where: { businessId: business.id },
    orderBy: { createdAt: "desc" },
    take: 10,
    include: { event: { select: { type: true } } },
  });

  const gmailBadge = !googleConfigured
    ? "Sin configurar"
    : !account
      ? "Sin cuenta"
      : !gmailReady
        ? "Falta permiso"
        : business.gmailEnabled
          ? "Activo"
          : "Listo";

  return (
    <div className="space-y-6">
      <header>
        <h1 className="page-title">Integraciones</h1>
        <p className="page-sub">
          Las conexiones externas del asistente. Los tokens se guardan cifrados y nunca se muestran en pantalla.
        </p>
      </header>

      {params.error === "google" ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm">
          No se pudo conectar Google. Revisa la configuración e inténtalo de nuevo.
        </p>
      ) : null}
      {params.ok === "google" ? (
        <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm">
          Google quedó conectado. Calendar y Gmail comparten la misma cuenta.
        </p>
      ) : null}
      {params.ok === "google-disconnected" ? (
        <p className="rounded-lg border px-4 py-3 text-sm">
          Google quedó desconectado. Calendar y Gmail dejaron de funcionar hasta que reconectes.
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="card-hover">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
                <CalendarCheck2 className="h-5 w-5" />
              </div>
              <Badge variant={calendarReady ? "secondary" : "outline"}>
                {calendarReady
                  ? "Conectado"
                  : account
                    ? "Reconectar"
                    : googleConfigured
                      ? "Disponible"
                      : "Sin configurar"}
              </Badge>
            </div>
            <CardTitle className="mt-2 text-base">Google Calendar</CardTitle>
            <CardDescription>
              {calendarReady
                ? `Conectado como ${account?.email || "tu cuenta de Google"}. El asistente crea y consulta citas en este calendario.`
                : account
                  ? "La cuenta de Google está conectada, pero no autorizó Calendar. Reconecta para habilitarlo."
                  : "El asistente crea y consulta citas en el calendario del negocio, y evita dobles reservas con FreeBusy."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!canWrite ? (
              <p className="text-muted-foreground text-xs">
                Solo el administrador de la agencia puede conectar o desconectar integraciones.
              </p>
            ) : calendarReady ? (
              <div className="space-y-2">
                <form action="/api/integrations/google/disconnect" method="post">
                  <button
                    type="submit"
                    className={buttonVariants({ variant: "outline", className: "w-full" })}
                  >
                    Desconectar Google
                  </button>
                </form>
                <p className="text-muted-foreground text-xs">
                  Gmail usa la misma cuenta y también se desconecta.
                </p>
              </div>
            ) : googleConfigured ? (
              <a
                href="/api/integrations/google/connect"
                className={buttonVariants({ variant: "outline", className: "w-full" })}
              >
                {account ? "Reconectar Calendar" : "Conectar"}
              </a>
            ) : (
              <button
                type="button"
                disabled
                className={buttonVariants({ variant: "outline", className: "w-full" })}
              >
                Falta configurar GOOGLE_CLIENT_ID
              </button>
            )}
          </CardContent>
        </Card>

        <Card className="card-hover sm:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
                <Mail className="h-5 w-5" />
              </div>
              <Badge variant={gmailReady && business.gmailEnabled ? "secondary" : "outline"}>
                {gmailBadge}
              </Badge>
            </div>
            <CardTitle className="mt-2 text-base">Gmail</CardTitle>
            <CardDescription>
              {gmailReady
                ? `Confirmación, cancelación y reprogramación de citas desde ${account?.email || "la cuenta conectada"}.`
                : "Envía por correo la confirmación, cancelación o reprogramación de una cita al paciente."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {!googleConfigured ? (
              <p className="rounded-lg border border-dashed px-4 py-3 text-sm">
                Falta configurar el cliente OAuth de Google en el servidor. Sin eso no se puede conectar Gmail.
              </p>
            ) : !account ? (
              <div className="space-y-3">
                <p className="text-muted-foreground text-sm">
                  Conecta la cuenta de Google del negocio. Se pedirá permiso para enviar correo y conservar el
                  calendario que ya estuviera autorizado.
                </p>
                {canWrite ? (
                  <a
                    href="/api/integrations/google/connect?feature=gmail"
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Conectar Google
                  </a>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    Solo el administrador de la agencia puede conectar Gmail.
                  </p>
                )}
              </div>
            ) : !gmailReady ? (
              <div className="space-y-3">
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm">
                  La cuenta {account.email} está conectada, pero no autorizó el envío de correo. Reconecta y
                  acepta el permiso de Gmail.
                </p>
                {canWrite ? (
                  <a
                    href="/api/integrations/google/connect?feature=gmail"
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Reconectar y autorizar Gmail
                  </a>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    Solo el administrador de la agencia puede reconectar Google.
                  </p>
                )}
              </div>
            ) : (
              <>
                {canWrite ? (
                  <div className="grid gap-6 lg:grid-cols-2">
                    <div>
                      <h3 className="text-sm font-medium">Configuración</h3>
                      <ActionForm
                        action={saveGmailSettingsAction}
                        submitLabel="Guardar Gmail"
                        className="mt-3 space-y-4"
                      >
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            name="gmailEnabled"
                            defaultChecked={business.gmailEnabled}
                            className="accent-primary h-4 w-4"
                          />
                          Enviar correos de cita
                        </label>
                        <div className="space-y-1.5">
                          <Label htmlFor="gmail-from-name">Nombre del remitente</Label>
                          <Input
                            id="gmail-from-name"
                            name="gmailFromName"
                            defaultValue={business.gmailFromName}
                            placeholder={business.name}
                            maxLength={120}
                          />
                          <p className="text-muted-foreground text-xs">
                            Si lo dejas vacío se usa el nombre del negocio. La dirección siempre es {account.email}.
                          </p>
                        </div>
                        <div className="space-y-2">
                          <p className="text-sm font-medium">Eventos</p>
                          {GMAIL_EVENT_TYPES.map((type) => (
                            <label key={type} className="flex items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                name={`event:${type}`}
                                defaultChecked={business.gmailEvents.includes(type)}
                                className="accent-primary h-4 w-4"
                              />
                              {GMAIL_EVENT_LABEL[type]}
                            </label>
                          ))}
                          <p className="text-muted-foreground text-xs">
                            Solo se envía a contactos con correo, sin «no contactar» y fuera de conversaciones de prueba.
                          </p>
                        </div>
                      </ActionForm>
                    </div>

                    <div>
                      <h3 className="text-sm font-medium">Correo de prueba</h3>
                      <p className="text-muted-foreground mt-1 text-xs">
                        Envía un mensaje simple para comprobar la conexión. No crea un evento de integración.
                      </p>
                      <ActionForm
                        action={sendTestEmailAction}
                        submitLabel="Enviar prueba"
                        pendingLabel="Enviando…"
                        variant="outline"
                        className="mt-3 space-y-3"
                      >
                        <div className="space-y-1.5">
                          <Label htmlFor="gmail-test-to">Destinatario</Label>
                          <Input
                            id="gmail-test-to"
                            name="to"
                            type="email"
                            placeholder="tu@correo.com"
                            required
                          />
                        </div>
                      </ActionForm>
                    </div>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    Solo el administrador de la agencia puede cambiar la configuración de Gmail.
                  </p>
                )}

                <div>
                  <h3 className="text-sm font-medium">Últimos envíos</h3>
                  {recentDeliveries.length === 0 ? (
                    <p className="text-muted-foreground mt-2 text-sm">
                      Aún no hay envíos registrados.
                    </p>
                  ) : (
                    <div className="mt-3 overflow-x-auto rounded-lg border">
                      <table className="w-full text-sm">
                        <thead className="bg-secondary/50 text-muted-foreground text-left text-xs">
                          <tr>
                            <th className="px-3 py-2 font-medium">Evento</th>
                            <th className="px-3 py-2 font-medium">Estado</th>
                            <th className="px-3 py-2 font-medium">Intentos</th>
                            <th className="px-3 py-2 font-medium">Fecha</th>
                            <th className="px-3 py-2 font-medium">Detalle</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {recentDeliveries.map((delivery) => (
                            <tr key={delivery.id}>
                              <td className="px-3 py-2">
                                {isAppointmentEventType(delivery.event.type)
                                  ? GMAIL_EVENT_LABEL[delivery.event.type]
                                  : delivery.event.type}
                              </td>
                              <td className="px-3 py-2">
                                <Badge variant={deliveryVariant(delivery.status)}>
                                  {DELIVERY_LABEL[delivery.status]}
                                </Badge>
                              </td>
                              <td className="px-3 py-2">{delivery.attempts}</td>
                              <td className="text-muted-foreground px-3 py-2 whitespace-nowrap">
                                {fmt(delivery.createdAt, business.timezone)}
                              </td>
                              <td
                                className="text-muted-foreground max-w-[240px] truncate px-3 py-2 text-xs"
                                title={delivery.lastError ?? ""}
                              >
                                {shortError(delivery.lastError)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {upcoming.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.name} className="card-hover">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
                    <Icon className="h-5 w-5" />
                  </div>
                  <Badge variant="outline">Próximamente</Badge>
                </div>
                <CardTitle className="mt-2 text-base">{item.name}</CardTitle>
                <CardDescription>{item.desc}</CardDescription>
              </CardHeader>
              <CardContent>
                <button
                  type="button"
                  disabled
                  className={buttonVariants({ variant: "outline", className: "w-full" })}
                >
                  Próximamente
                </button>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
