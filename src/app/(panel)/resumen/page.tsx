import Link from "next/link";
import {
  BookOpen,
  Bot,
  CalendarDays,
  Circle,
  CircleCheck,
  MessageCircle,
  Monitor,
  Radio,
  Sparkles,
  Zap,
} from "lucide-react";
import { prisma } from "@/lib/db";
import { envConfig } from "@/lib/config";
import {
  dateKeyInTimeZone,
  fmtAgendaTime,
  todayKey,
} from "@/lib/agenda-dates";
import { hasCapability } from "@/lib/permissions";
import { requireUser } from "@/server/auth";
import { AssistantToggle } from "@/components/assistant-toggle";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

function StatusItem({ done, label }: { done: boolean; label: string }) {
  return (
    <li className="flex items-start gap-2.5 text-sm">
      {done ? (
        <CircleCheck className="text-primary mt-0.5 h-4 w-4 shrink-0" />
      ) : (
        <Circle className="text-muted-foreground mt-0.5 h-4 w-4 shrink-0" />
      )}
      <span className={done ? "" : "text-muted-foreground"}>{label}</span>
    </li>
  );
}

export default async function ResumenPage() {
  const user = await requireUser();
  const canConfigure = hasCapability(user.role, "config:write");
  const business = user.membership
    ? await prisma.business.findUnique({
        where: { id: user.membership.businessId },
        include: { behavior: true },
      })
    : null;

  const counts = business
    ? await Promise.all([
        prisma.service.count({ where: { businessId: business.id, active: true } }),
        prisma.faq.count({ where: { businessId: business.id } }),
        prisma.businessHour.count({ where: { businessId: business.id } }),
      ])
    : [0, 0, 0];
  const [services, faqs, hours] = counts;

  const timezone = business?.timezone ?? "America/Mexico_City";
  const today = todayKey(timezone);
  const todayAnchor = new Date(`${today}T12:00:00.000Z`).getTime();
  const todayAppointments = business
    ? (
        await prisma.appointment.findMany({
          where: {
            businessId: business.id,
            status: "BOOKED",
            startAt: {
              gte: new Date(todayAnchor - 36 * 3600 * 1000),
              lte: new Date(todayAnchor + 36 * 3600 * 1000),
            },
            conversation: { isTest: false },
          },
          orderBy: { startAt: "asc" },
          select: {
            id: true,
            startAt: true,
            contact: { select: { name: true, phone: true } },
            service: { select: { name: true } },
          },
        })
      ).filter((row) => dateKeyInTimeZone(row.startAt, timezone) === today)
    : [];

  const openrouterReady = Boolean(envConfig().OPENROUTER_API_KEY);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="page-title">Resumen</h1>
        <p className="page-sub">
          {canConfigure
            ? "El pulso de la instalación: qué está listo y qué falta para el primer cliente real."
            : "El pulso de la instalación."}
        </p>
      </header>

      {business ? (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Interruptor del asistente */}
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>{business.name}</CardTitle>
              <CardDescription>
                {business.focus ? business.focus.slice(0, 120) : "Sin descripción del giro todavía."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <AssistantToggle on={business.assistantOn} disabled={!canConfigure} />
              <div className="text-muted-foreground space-y-1.5 text-sm">
                <p className="flex items-center gap-2">
                  <Bot className="h-4 w-4" /> Asistente: {business.behavior?.assistantName ?? "sin nombre"}
                </p>
                <p className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4" /> Modelo: <code className="text-xs">{business.aiModel}</code>
                </p>
                <p className="flex items-center gap-2">
                  <Zap className="h-4 w-4" />
                  {openrouterReady ? (
                    <span>OpenRouter: <Badge variant="secondary">clave lista</Badge></span>
                  ) : (
                    <span>
                      OpenRouter: <Badge variant="outline">sin clave</Badge>{" "}
                      <span className="text-muted-foreground">(en .env)</span>
                    </span>
                  )}
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Lista de preparación */}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Preparación del asistente</CardTitle>
              <CardDescription>Lo que necesita estar listo para arrancar con un cliente real.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <ul className="space-y-2.5">
                <StatusItem done label="Instalación y usuarios listos" />
                <StatusItem done={services > 0} label={`Sabes que atiende: ${services} servicios activos`} />
                <StatusItem done={faqs > 0} label={`Preguntas cargadas: ${faqs}`} />
                <StatusItem done={hours > 0} label={`Horario cargado: ${hours} tramos`} />
                <StatusItem done={openrouterReady} label="Modelo de IA configurado" />
                <StatusItem done={false} label="Canal WhatsApp conectado (fase 4)" />
                <StatusItem done={false} label="Chat web en tu sitio (fase 2)" />
              </ul>
              <div className="flex flex-wrap gap-2">
                <Link
                  href="/comportamiento"
                  className="border-input bg-background hover:bg-accent hover:text-accent-foreground inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium"
                >
                  <Bot className="h-4 w-4" /> Comportamiento
                </Link>
                <Link
                  href="/conocimiento"
                  className="border-input bg-background hover:bg-accent hover:text-accent-foreground inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium"
                >
                  <BookOpen className="h-4 w-4" /> Conocimiento
                </Link>
                <Link
                  href="/probar"
                  className="border-input bg-background hover:bg-accent hover:text-accent-foreground inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium"
                >
                  <MessageCircle className="h-4 w-4" /> Probar
                </Link>
              </div>
            </CardContent>
          </Card>

          {/* Citas de hoy */}
          <Card className="lg:col-span-3">
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <CardTitle>Citas de hoy</CardTitle>
                  <CardDescription>
                    Lo que el asistente reservó para hoy en la agenda del negocio.
                  </CardDescription>
                </div>
                <Link
                  href={`/agenda?d=${today}`}
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  Ver agenda
                </Link>
              </div>
            </CardHeader>
            <CardContent>
              {todayAppointments.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  Sin citas reservadas para hoy. Puedes revisar otros días en la agenda.
                </p>
              ) : (
                <>
                  <ul className="divide-y text-sm">
                    {todayAppointments.slice(0, 4).map((appointment) => (
                      <li
                        key={appointment.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <span className="font-medium tabular-nums">
                          {fmtAgendaTime(appointment.startAt, timezone)}
                          <span className="text-muted-foreground font-normal">
                            {" · "}
                            {appointment.contact?.name ||
                              appointment.contact?.phone ||
                              "Paciente"}
                          </span>
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {appointment.service?.name ?? "Sin servicio"}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {todayAppointments.length > 4 ? (
                    <p className="text-muted-foreground mt-2 text-xs">
                      +{todayAppointments.length - 4}{" "}
                      {todayAppointments.length - 4 === 1 ? "cita más" : "citas más"} en la agenda.
                    </p>
                  ) : null}
                </>
              )}
            </CardContent>
          </Card>

          {/* Canales */}
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>Canales</CardTitle>
              <CardDescription>De dónde llegan los mensajes del cliente.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 text-sm md:grid-cols-3">
              <div className="bg-muted/40 flex items-start gap-3 rounded-lg p-3">
                <MessageCircle className="mt-0.5 h-5 w-5" />
                <div>
                  <p className="font-medium">WhatsApp</p>
                  <p className="text-muted-foreground text-xs mt-0.5">
                    {business?.whatsappNumber
                      ? `Conectado con el número ${business.whatsappNumber}.`
                      : "Configura tu número y API key en Canales para responder por WhatsApp."}
                  </p>
                  <Badge variant={business?.whatsappNumber ? "secondary" : "outline"} className="mt-2">
                    {business?.whatsappNumber ? "Configurado" : "Fase 4"}
                  </Badge>
                </div>
              </div>
              <div className="bg-muted/40 flex items-start gap-3 rounded-lg p-3">
                <Monitor className="mt-0.5 h-5 w-5" />
                <div>
                  <p className="font-medium">Chat web</p>
                  <p className="text-muted-foreground text-xs mt-0.5">
                    Burbuja + página de prueba demo. Llega en la fase 2 con el motor de conversaciones.
                  </p>
                  <Badge variant="outline" className="mt-2">Fase 2</Badge>
                </div>
              </div>
              <div className="bg-muted/40 flex items-start gap-3 rounded-lg p-3">
                <Radio className="mt-0.5 h-5 w-5" />
                <div>
                  <p className="font-medium">Traspaso a humano</p>
                  <p className="text-muted-foreground text-xs mt-0.5">
                    Bandeja en Conversaciones con historial, control humano y respuesta como persona del equipo.
                  </p>
                  <Badge variant="secondary" className="mt-2">Disponible</Badge>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Sin negocio todavía</CardTitle>
            <CardDescription>
              {canConfigure
                ? "Crea el negocio desde Conocimiento para empezar a configurar el asistente."
                : "Pide al administrador que cree el negocio."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {canConfigure ? (
              <Link
                href="/conocimiento"
                className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-8 items-center justify-center rounded-lg px-3 text-sm font-medium"
              >
                Ir a Conocimiento
              </Link>
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
