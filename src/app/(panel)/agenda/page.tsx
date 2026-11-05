import Link from "next/link";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Search,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { hasCapability } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { prisma } from "@/lib/db";
import { requireCapability } from "@/server/auth";
import {
  addDays,
  fmtAgendaDay,
  fmtAgendaTime,
  getAgendaAppointment,
  listAgenda,
  parseAgendaDate,
  parseAgendaFilter,
  todayKey,
  type AgendaFilter,
} from "@/server/agenda";
import { AgendaPanel } from "./agenda-panel";

export const dynamic = "force-dynamic";

function agendaHref(params: {
  date: string;
  filter: AgendaFilter;
  search?: string;
  selected?: string;
}): string {
  const query = new URLSearchParams();
  query.set("d", params.date);
  if (params.filter !== "all") query.set("f", params.filter);
  if (params.search) query.set("q", params.search);
  if (params.selected) query.set("c", params.selected);
  return `/agenda?${query.toString()}`;
}

export default async function AgendaPage({
  searchParams,
}: {
  searchParams: Promise<{ d?: string; f?: string; q?: string; c?: string }>;
}) {
  const user = await requireCapability("appointments:view");
  const businessId = user.membership!.businessId;
  const params = await searchParams;

  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: { timezone: true },
  });
  const timezone = business?.timezone ?? "America/Mexico_City";
  const date = parseAgendaDate(params.d, timezone);
  const filter = parseAgendaFilter(params.f);
  const search = typeof params.q === "string" ? params.q.trim() : "";
  const selectedId = typeof params.c === "string" ? params.c : null;

  const [{ appointments, counts }, selected] = await Promise.all([
    listAgenda({ businessId, date, status: filter, search, timeZone: timezone }),
    selectedId
      ? getAgendaAppointment({ businessId, appointmentId: selectedId })
      : Promise.resolve(null),
  ]);

  const canWrite = hasCapability(user.role, "appointments:write");
  const filters: Array<{ id: AgendaFilter; label: string; count: number }> = [
    { id: "all", label: "Todas", count: counts.total },
    { id: "BOOKED", label: "Reservadas", count: counts.booked },
    { id: "CANCELLED", label: "Canceladas", count: counts.cancelled },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Agenda</h1>
          <p className="page-sub">
            Las citas que el asistente reservó, con cancelación y reprogramación desde el panel.
          </p>
        </div>
        <Badge variant="outline">Fase 3</Badge>
      </header>

      <Card>
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <Link
                href={agendaHref({ date: addDays(date, -1), filter, search })}
                className={cn(buttonVariants({ variant: "outline", size: "icon-sm" }))}
                aria-label="Día anterior"
              >
                <ChevronLeft className="h-4 w-4" />
              </Link>
              <div className="min-w-48 px-1 text-center">
                <p className="text-sm font-semibold capitalize">{fmtAgendaDay(date)}</p>
                <p className="text-muted-foreground text-[11px]">
                  {counts.total} {counts.total === 1 ? "cita" : "citas"} · {counts.booked}{" "}
                  {counts.booked === 1 ? "reservada" : "reservadas"} · {counts.cancelled}{" "}
                  {counts.cancelled === 1 ? "cancelada" : "canceladas"}
                </p>
              </div>
              <Link
                href={agendaHref({ date: addDays(date, 1), filter, search })}
                className={cn(buttonVariants({ variant: "outline", size: "icon-sm" }))}
                aria-label="Día siguiente"
              >
                <ChevronRight className="h-4 w-4" />
              </Link>
              <Link
                href={agendaHref({ date: todayKey(timezone), filter, search })}
                className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "ml-1")}
              >
                Hoy
              </Link>
            </div>

            <form action="/agenda" method="get" className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="d" value={date} />
              {filter !== "all" ? <input type="hidden" name="f" value={filter} /> : null}
              <div className="relative">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2" />
                <Input
                  name="q"
                  defaultValue={search}
                  placeholder="Buscar paciente"
                  className="w-52 pl-8"
                  aria-label="Buscar en la agenda"
                />
                {search ? (
                  <Link
                    href={agendaHref({ date, filter })}
                    className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2"
                    aria-label="Limpiar búsqueda"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Link>
                ) : null}
              </div>
              <button
                type="submit"
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                Buscar
              </button>
            </form>
          </div>

          <div className="flex flex-wrap gap-1">
            {filters.map((item) => {
              const active = item.id === filter;
              return (
                <Link
                  key={item.id}
                  href={agendaHref({ date, filter: item.id, search })}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                  <span className={cn("text-[10px]", active ? "opacity-80" : "opacity-70")}>
                    {item.count}
                  </span>
                </Link>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="overflow-hidden py-0">
          {appointments.length === 0 ? (
            <div className="text-muted-foreground flex flex-col items-center gap-2 px-4 py-14 text-center">
              <CalendarDays className="h-9 w-9" />
              <p className="text-foreground text-sm font-medium">
                {search ? "No hay citas que coincidan." : "No hay citas este día."}
              </p>
              <p className="max-w-sm text-xs leading-relaxed">
                {search
                  ? "Prueba con otro nombre o limpia la búsqueda."
                  : "Cuando el asistente reserve una cita aparecerá aquí. Las conversaciones de Probar no se incluyen."}
              </p>
            </div>
          ) : (
            <ul className="divide-y">
              {appointments.map((appointment) => {
                const patient =
                  appointment.contact?.name ||
                  appointment.conversation.contact?.name ||
                  appointment.contact?.phone ||
                  appointment.conversation.contact?.phone ||
                  "Paciente sin nombre";
                const cancelled = appointment.status === "CANCELLED";
                const active = appointment.id === selectedId;
                return (
                  <li key={appointment.id}>
                    <Link
                      href={agendaHref({ date, filter, search, selected: appointment.id })}
                      className={cn(
                        "hover:bg-muted/50 block px-4 py-3 transition-colors",
                        active && "bg-muted",
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <div className="w-14 shrink-0 text-right">
                          <p className="text-sm font-semibold tabular-nums">
                            {fmtAgendaTime(appointment.startAt, timezone)}
                          </p>
                          <p className="text-muted-foreground text-[10px] tabular-nums">
                            {fmtAgendaTime(appointment.endAt, timezone)}
                          </p>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-medium">{patient}</p>
                            <Badge variant={cancelled ? "outline" : "secondary"}>
                              {cancelled ? "Cancelada" : "Reservada"}
                            </Badge>
                          </div>
                          <p className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-1.5 truncate text-xs">
                            <span className="truncate">
                              {appointment.service?.name ?? "Sin servicio"}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <MessageCircle className="h-3 w-3" />
                              {appointment.conversation.channel === "WHATSAPP"
                                ? "WhatsApp"
                                : "Chat web"}
                            </span>
                          </p>
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {selected ? (
          <AgendaPanel appointment={selected} timezone={timezone} canWrite={canWrite} />
        ) : (
          <Card className="border-dashed py-0">
            <div className="text-muted-foreground flex min-h-56 flex-col items-center justify-center gap-2 p-6 text-center">
              <CalendarDays className="h-9 w-9" />
              <p className="text-foreground text-sm font-medium">Elige una cita</p>
              <p className="max-w-xs text-xs leading-relaxed">
                Verás el detalle, el acceso a la conversación y las acciones de cancelar o
                reprogramar.
              </p>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
