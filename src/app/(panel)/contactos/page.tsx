import Link from "next/link";
import { Contact, Search, UserX, X } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { fmtDate } from "@/lib/format";
import { hasCapability } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { requireCapability } from "@/server/auth";
import { getContact, listContacts } from "@/server/contacts";
import { ContactPanel } from "./contact-panel";

export const dynamic = "force-dynamic";

function contactsHref(params: { search?: string; selected?: string }): string {
  const query = new URLSearchParams();
  if (params.search) query.set("q", params.search);
  if (params.selected) query.set("c", params.selected);
  const suffix = query.toString();
  return suffix ? `/contactos?${suffix}` : "/contactos";
}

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

export default async function ContactosPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; c?: string; eliminado?: string }>;
}) {
  const user = await requireCapability("contacts:view");
  const businessId = user.membership!.businessId;
  const params = await searchParams;
  const search = typeof params.q === "string" ? params.q.trim() : "";
  const selectedId = typeof params.c === "string" ? params.c : null;

  const [{ contacts, counts }, selected] = await Promise.all([
    listContacts({ businessId, search }),
    selectedId ? getContact({ businessId, contactId: selectedId }) : Promise.resolve(null),
  ]);

  const canWrite = hasCapability(user.role, "contacts:write");
  const canExport = hasCapability(user.role, "contacts:export");
  const canDelete = hasCapability(user.role, "contacts:delete");

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Contactos</h1>
          <p className="page-sub">
            Los pacientes del negocio y sus derechos ARCO: acceso, rectificación, cancelación y
            oposición.
          </p>
        </div>
        <Badge variant="outline">Fase 3</Badge>
      </header>

      {params.eliminado === "1" ? (
        <div className="rounded-lg border border-emerald-600/30 bg-emerald-600/5 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">
          Contacto eliminado junto con sus conversaciones, mensajes y citas del negocio.
        </div>
      ) : null}

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4">
          <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
            <span className="text-foreground font-medium">
              {counts.total} {counts.total === 1 ? "contacto" : "contactos"}
            </span>
            <span>{counts.withAppointments} con citas reservadas</span>
            <span className="inline-flex items-center gap-1">
              <UserX className="h-3.5 w-3.5" />
              {counts.optedOut} con oposición
            </span>
          </div>

          <form action="/contactos" method="get" className="flex items-center gap-2">
            <div className="relative">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2" />
              <Input
                name="q"
                defaultValue={search}
                placeholder="Buscar por nombre, teléfono o correo"
                className="w-64 pl-8"
                aria-label="Buscar contactos"
              />
              {search ? (
                <Link
                  href="/contactos"
                  className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2"
                  aria-label="Limpiar búsqueda"
                >
                  <X className="h-3.5 w-3.5" />
                </Link>
              ) : null}
            </div>
            <button type="submit" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
              Buscar
            </button>
          </form>
        </CardContent>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
        <Card className="overflow-hidden py-0">
          {contacts.length === 0 ? (
            <div className="text-muted-foreground flex flex-col items-center gap-2 px-4 py-14 text-center">
              <Contact className="h-9 w-9" />
              <p className="text-foreground text-sm font-medium">
                {search ? "No hay contactos que coincidan." : "Todavía no hay contactos."}
              </p>
              <p className="max-w-sm text-xs leading-relaxed">
                {search
                  ? "Prueba con otro nombre, teléfono o correo."
                  : "Los contactos aparecen cuando alguien escribe al asistente o reserva una cita."}
              </p>
            </div>
          ) : (
            <ul className="divide-y">
              {contacts.map((contact) => {
                const label = contact.name || contact.phone || "Contacto sin nombre";
                const active = contact.id === selectedId;
                return (
                  <li key={contact.id}>
                    <Link
                      href={contactsHref({ search, selected: contact.id })}
                      className={cn(
                        "hover:bg-muted/50 block px-4 py-3 transition-colors",
                        active && "bg-muted",
                      )}
                    >
                      <div className="flex items-start gap-3">
                        <Avatar className="h-9 w-9 shrink-0">
                          <AvatarFallback className="bg-secondary text-secondary-foreground text-xs font-semibold">
                            {initials(label)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-medium">{label}</p>
                            {contact.doNotContact ? (
                              <Badge variant="destructive">No contactar</Badge>
                            ) : null}
                          </div>
                          <p className="text-muted-foreground mt-0.5 truncate text-xs">
                            {[contact.phone, contact.email].filter(Boolean).join(" · ") ||
                              "Sin teléfono ni correo"}
                          </p>
                          <p className="text-muted-foreground mt-1 text-[10px]">
                            {contact._count.conversations}{" "}
                            {contact._count.conversations === 1
                              ? "conversación"
                              : "conversaciones"}{" "}
                            · {contact._count.appointments}{" "}
                            {contact._count.appointments === 1 ? "cita" : "citas"}
                            {contact.conversations[0]
                              ? ` · Última ${fmtDate(contact.conversations[0].lastMessageAt)}`
                              : ""}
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
          <ContactPanel
            contact={selected}
            canWrite={canWrite}
            canExport={canExport}
            canDelete={canDelete}
          />
        ) : (
          <Card className="border-dashed py-0">
            <div className="text-muted-foreground flex min-h-56 flex-col items-center justify-center gap-2 p-6 text-center">
              <Contact className="h-9 w-9" />
              <p className="text-foreground text-sm font-medium">Elige un contacto</p>
              <p className="max-w-xs text-xs leading-relaxed">
                Verás su historial, sus citas y las acciones de rectificación, exportación,
                oposición y borrado.
              </p>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
