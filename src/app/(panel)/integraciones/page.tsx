import { CalendarCheck2, CreditCard, Hash, Mail, Table, Webhook } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { prisma } from "@/lib/db";
import { hasCapability } from "@/lib/permissions";
import { requireCapability } from "@/server/auth";
import { requireBusiness } from "@/server/business";
import { isGoogleConfigured } from "@/server/integrations/google/oauth";

export const dynamic = "force-dynamic";

const upcoming = [
  {
    icon: Mail,
    name: "Gmail",
    desc: "Enviar por correo la confirmación de las citas y las notas de conversaciones importantes. Fase 4.",
  },
  {
    icon: Table,
    name: "Google Sheets",
    desc: "Registrar leads y citas en una hoja para reportes del negocio. Fase 4.",
  },
  {
    icon: Hash,
    name: "Slack",
    desc: "Avisos de traspaso a humano urgente en un canal del equipo. Fase 4.",
  },
  {
    icon: CreditCard,
    name: "Stripe",
    desc: "Cobro de depósitos o anticipos de citas dentro del chat. Fase 4.",
  },
  {
    icon: Webhook,
    name: "Webhooks propios",
    desc: "Disparar sistemas del negocio (CRM, ERP) con eventos del asistente. Fase 4.",
  },
];

export default async function IntegracionesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const params = await searchParams;
  const user = await requireCapability("config:view");
  const business = await requireBusiness();
  const account = await prisma.oauthAccount.findUnique({ where: { businessId: business.id } });
  const googleConfigured = isGoogleConfigured();
  const canWrite = hasCapability(user.role, "integrations:write");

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
          No se pudo conectar Google Calendar. Revisa la configuración e inténtalo de nuevo.
        </p>
      ) : null}
      {params.ok === "google" ? (
        <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm">
          Google Calendar quedó conectado.
        </p>
      ) : null}
      {params.ok === "google-disconnected" ? (
        <p className="rounded-lg border px-4 py-3 text-sm">Google Calendar quedó desconectado.</p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="card-hover">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
                <CalendarCheck2 className="h-5 w-5" />
              </div>
              <Badge variant={account ? "secondary" : "outline"}>
                {account ? "Conectado" : googleConfigured ? "Disponible" : "Sin configurar"}
              </Badge>
            </div>
            <CardTitle className="mt-2 text-base">Google Calendar</CardTitle>
            <CardDescription>
              {account
                ? `Conectado como ${account.email || "tu cuenta de Google"}. El asistente crea y consulta citas en este calendario.`
                : "El asistente crea y consulta citas en el calendario del negocio, y evita dobles reservas con FreeBusy."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!canWrite ? (
              <p className="text-muted-foreground text-xs">
                Solo el administrador de la agencia puede conectar o desconectar integraciones.
              </p>
            ) : account ? (
              <form action="/api/integrations/google/disconnect" method="post">
                <button type="submit" className={buttonVariants({ variant: "outline", className: "w-full" })}>
                  Desconectar
                </button>
              </form>
            ) : googleConfigured ? (
              <a
                href="/api/integrations/google/connect"
                className={buttonVariants({ variant: "outline", className: "w-full" })}
              >
                Conectar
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

        {upcoming.map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.name} className="card-hover">
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div className="bg-secondary text-secondary-foreground flex h-10 w-10 items-center justify-center rounded-lg">
                    <Icon className="h-5 w-5" />
                  </div>
                  <Badge variant="outline">Fase 4</Badge>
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
                  Conectar
                </button>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
