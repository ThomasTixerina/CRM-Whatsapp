import Link from "next/link";
import { CalendarClock, Contact, MessageCircle } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  fmtAgendaDay,
  fmtAgendaTime,
  dateKeyInTimeZone,
  toDatetimeLocalValue,
  type AgendaAppointmentDetail,
} from "@/server/agenda";
import {
  cancelAppointmentAction,
  rescheduleAppointmentAction,
} from "@/server/actions/agenda";

export function AgendaPanel({
  appointment,
  timezone,
  canWrite,
}: {
  appointment: AgendaAppointmentDetail;
  timezone: string;
  canWrite: boolean;
}) {
  const patient =
    appointment.contact?.name ||
    appointment.conversation.contact?.name ||
    appointment.contact?.phone ||
    appointment.conversation.contact?.phone ||
    "Paciente sin nombre";
  const phone = appointment.contact?.phone || appointment.conversation.contact?.phone || null;
  const cancelled = appointment.status === "CANCELLED";
  const day = fmtAgendaDay(dateKeyInTimeZone(appointment.startAt, timezone));
  const pendingReminder = appointment.scheduledTasks[0] ?? null;

  return (
    <section className="bg-card overflow-hidden rounded-xl border">
      <div className="space-y-2 border-b p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">{day}</p>
            <p className="text-lg font-semibold tabular-nums">
              {fmtAgendaTime(appointment.startAt, timezone)} –{" "}
              {fmtAgendaTime(appointment.endAt, timezone)}
            </p>
          </div>
          <Badge variant={cancelled ? "outline" : "secondary"}>
            {cancelled ? "Cancelada" : "Reservada"}
          </Badge>
        </div>
        <div>
          <p className="text-sm font-medium">{patient}</p>
          <p className="text-muted-foreground text-xs">
            {phone || "Sin teléfono registrado"}
          </p>
        </div>
      </div>

      <div className="space-y-4 p-4">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Servicio</dt>
          <dd className="text-right font-medium">{appointment.service?.name ?? "Sin servicio"}</dd>
          <dt className="text-muted-foreground">Canal</dt>
          <dd className="text-right font-medium">
            {appointment.conversation.channel === "WHATSAPP" ? "WhatsApp" : "Chat web"}
          </dd>
          <dt className="text-muted-foreground">Recordatorio</dt>
          <dd className="text-right font-medium">
            {pendingReminder ? "Pendiente" : cancelled ? "No aplica" : "Sin recordatorio pendiente"}
          </dd>
        </dl>

        <div className="flex flex-wrap gap-2">
          <Link
            href={`/conversaciones?c=${appointment.conversationId}`}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
          >
            <MessageCircle className="h-3.5 w-3.5" />
            Ver conversación
          </Link>
          {appointment.contact ? (
            <Link
              href={`/contactos?c=${appointment.contact.id}`}
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
            >
              <Contact className="h-3.5 w-3.5" />
              Ver contacto
            </Link>
          ) : null}
        </div>

        {cancelled ? (
          <div className="bg-muted/50 space-y-1 rounded-lg border border-dashed p-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium">
              <CalendarClock className="text-muted-foreground h-3.5 w-3.5" />
              Cita cancelada
            </p>
            <p className="text-muted-foreground text-xs leading-relaxed">
              {appointment.cancelReason || "Sin motivo registrado."}
            </p>
          </div>
        ) : canWrite ? (
          <div className="space-y-4 border-t pt-4">
            <div>
              <p className="text-sm font-medium">Reprogramar</p>
              <p className="text-muted-foreground mb-2 text-xs">
                Se validan horario, antelación y choques con otras citas.
              </p>
              <ActionForm
                action={rescheduleAppointmentAction}
                submitLabel="Mover cita"
                buttonSize="sm"
              >
                <input type="hidden" name="appointmentId" value={appointment.id} />
                <Label htmlFor="reschedule-startAt" className="mb-1.5">
                  Nueva fecha y hora
                </Label>
                <Input
                  id="reschedule-startAt"
                  name="startAt"
                  type="datetime-local"
                  defaultValue={toDatetimeLocalValue(appointment.startAt, timezone)}
                  required
                />
              </ActionForm>
            </div>

            <div className="border-t pt-4">
              <p className="text-sm font-medium">Cancelar cita</p>
              <p className="text-muted-foreground mb-2 text-xs">
                Se cancela el recordatorio y, si está conectado, el evento de Calendar.
              </p>
              <ActionForm
                action={cancelAppointmentAction}
                submitLabel="Cancelar cita"
                pendingLabel="Cancelando…"
                variant="destructive"
                buttonSize="sm"
                confirm="¿Cancelar esta cita? Esta acción no se puede deshacer."
              >
                <input type="hidden" name="appointmentId" value={appointment.id} />
                <Label htmlFor="cancel-reason" className="mb-1.5">
                  Motivo (opcional)
                </Label>
                <Input
                  id="cancel-reason"
                  name="reason"
                  placeholder="El paciente llamó para cancelar"
                  maxLength={500}
                />
              </ActionForm>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
