import Link from "next/link";
import {
  CalendarDays,
  Download,
  MessageCircle,
  ShieldCheck,
  UserX,
} from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { dateKeyInTimeZone } from "@/server/agenda";
import {
  deleteContactAction,
  setContactOptOutAction,
  updateContactAction,
} from "@/server/actions/contacts";
import type { ContactDetail } from "@/server/contacts";
import { StatusBadge } from "../conversaciones/status-badge";

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

export function ContactPanel({
  contact,
  canWrite,
  canExport,
  canDelete,
}: {
  contact: ContactDetail;
  canWrite: boolean;
  canExport: boolean;
  canDelete: boolean;
}) {
  const label = contact.name || contact.phone || "Contacto sin nombre";
  const timezone = contact.business.timezone;

  return (
    <section className="bg-card overflow-hidden rounded-xl border">
      <div className="space-y-3 border-b p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar className="h-10 w-10 shrink-0">
              <AvatarFallback className="bg-secondary text-secondary-foreground text-sm font-semibold">
                {initials(label)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{label}</p>
              <p className="text-muted-foreground truncate text-xs">
                {[contact.phone, contact.email].filter(Boolean).join(" · ") ||
                  "Sin teléfono ni correo"}
              </p>
            </div>
          </div>
          <Badge variant={contact.doNotContact ? "destructive" : "secondary"}>
            {contact.doNotContact ? "No contactar" : "Contactable"}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {canExport ? (
            <a
              href={`/api/contactos/${contact.id}/export`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Download className="h-3.5 w-3.5" />
              Exportar datos
            </a>
          ) : null}
          {canWrite ? (
            <ActionForm
              action={setContactOptOutAction}
              submitLabel={contact.doNotContact ? "Volver a permitir contacto" : "No contactar"}
              variant={contact.doNotContact ? "outline" : "destructive"}
              buttonSize="sm"
              layout="inline"
            >
              <input type="hidden" name="contactId" value={contact.id} />
              <input
                type="hidden"
                name="doNotContact"
                value={contact.doNotContact ? "false" : "true"}
              />
            </ActionForm>
          ) : null}
          {canDelete ? (
            <ActionForm
              action={deleteContactAction}
              submitLabel="Eliminar contacto"
              pendingLabel="Eliminando…"
              variant="destructive"
              buttonSize="sm"
              layout="inline"
              confirm={`¿Eliminar a ${label}? Se borrarán sus conversaciones, mensajes y citas de este negocio. Esta acción no se puede deshacer.`}
            >
              <input type="hidden" name="contactId" value={contact.id} />
            </ActionForm>
          ) : null}
        </div>

        <p className="text-muted-foreground flex items-start gap-1.5 text-[11px] leading-relaxed">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Derechos ARCO: exporta sus datos (acceso), corrige nombre o correo, elimina su
          información o marca “no contactar” para bloquear recordatorios.
        </p>
      </div>

      <div className="space-y-5 p-4">
        {contact.doNotContact ? (
          <div className="bg-destructive/5 border-destructive/20 flex items-start gap-2 rounded-lg border p-3 text-xs">
            <UserX className="text-destructive mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="text-foreground font-medium">Oposición registrada</p>
              <p className="text-muted-foreground leading-relaxed">
                No se envían recordatorios ni pruebas proactivas. El asistente sigue
                respondiendo si el cliente escribe primero.
                {contact.optedOutAt ? ` (desde ${fmtDate(contact.optedOutAt)})` : ""}
              </p>
            </div>
          </div>
        ) : null}

        <div>
          <p className="mb-2 text-sm font-medium">Datos del contacto</p>
          {canWrite ? (
            <ActionForm action={updateContactAction} submitLabel="Guardar cambios" buttonSize="sm">
              <input type="hidden" name="contactId" value={contact.id} />
              <div className="space-y-3">
                <div>
                  <Label htmlFor="contact-name" className="mb-1.5">
                    Nombre
                  </Label>
                  <Input
                    id="contact-name"
                    name="name"
                    defaultValue={contact.name}
                    maxLength={120}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="contact-email" className="mb-1.5">
                    Correo
                  </Label>
                  <Input
                    id="contact-email"
                    name="email"
                    type="email"
                    defaultValue={contact.email}
                    placeholder="paciente@correo.com"
                    maxLength={200}
                  />
                </div>
                <div>
                  <Label htmlFor="contact-note" className="mb-1.5">
                    Nota interna
                  </Label>
                  <Textarea
                    id="contact-note"
                    name="note"
                    defaultValue={contact.note}
                    placeholder="Preferencias, alergias, contexto de atención…"
                    maxLength={2000}
                    rows={3}
                  />
                </div>
                <p className="text-muted-foreground text-[11px]">
                  El teléfono es la identidad del canal y no se edita aquí.
                </p>
              </div>
            </ActionForm>
          ) : (
            <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Nombre</dt>
              <dd>{contact.name || "—"}</dd>
              <dt className="text-muted-foreground">Correo</dt>
              <dd>{contact.email || "—"}</dd>
              <dt className="text-muted-foreground">Nota</dt>
              <dd className="whitespace-pre-wrap">{contact.note || "—"}</dd>
            </dl>
          )}
        </div>

        <div>
          <p className="mb-2 text-sm font-medium">Conversaciones</p>
          {contact.conversations.length === 0 ? (
            <p className="text-muted-foreground text-xs">Sin conversaciones.</p>
          ) : (
            <ul className="space-y-1.5">
              {contact.conversations.map((conversation) => (
                <li key={conversation.id}>
                  <Link
                    href={`/conversaciones?c=${conversation.id}`}
                    className="hover:bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      <MessageCircle className="h-3.5 w-3.5" />
                      {conversation.channel === "WHATSAPP" ? "WhatsApp" : "Chat web"}
                      <StatusBadge status={conversation.status} />
                      <span className="text-muted-foreground">
                        {conversation._count.messages} mensajes
                      </span>
                    </span>
                    <span className="text-muted-foreground">{fmtDate(conversation.lastMessageAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <p className="mb-2 text-sm font-medium">Citas</p>
          {contact.appointments.length === 0 ? (
            <p className="text-muted-foreground text-xs">Sin citas registradas.</p>
          ) : (
            <ul className="space-y-1.5">
              {contact.appointments.map((appointment) => (
                <li key={appointment.id}>
                  <Link
                    href={`/agenda?d=${dateKeyInTimeZone(appointment.startAt, timezone)}&c=${appointment.id}`}
                    className="hover:bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      <CalendarDays className="h-3.5 w-3.5" />
                      {fmtDate(appointment.startAt)}
                      <span className="text-muted-foreground">
                        {appointment.service?.name ?? "Sin servicio"}
                      </span>
                    </span>
                    <Badge variant={appointment.status === "CANCELLED" ? "outline" : "secondary"}>
                      {appointment.status === "CANCELLED" ? "Cancelada" : "Reservada"}
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <p className="mb-2 text-sm font-medium">Actividad reciente</p>
          {contact.activities.length === 0 ? (
            <p className="text-muted-foreground text-xs">Sin eventos registrados.</p>
          ) : (
            <ul className="space-y-1.5">
              {contact.activities.map((activity) => (
                <li key={activity.id} className="rounded-lg border px-3 py-2 text-xs">
                  <p>{activity.summary}</p>
                  <p className="text-muted-foreground mt-0.5 text-[10px]">
                    {activity.kind} · {fmtDate(activity.createdAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
