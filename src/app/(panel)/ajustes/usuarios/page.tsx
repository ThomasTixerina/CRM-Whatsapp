import Link from "next/link";
import { ArrowLeft, Inbox, Mail, ShieldCheck, UserPlus, Users } from "lucide-react";
import { fmtDate } from "@/lib/format";
import { ROLE_DESCRIPTION, ROLE_LABEL } from "@/lib/permissions";
import { requireCapability } from "@/server/auth";
import { listMembers, listPendingAccessRequests, listPendingInvitations } from "@/server/identity";
import { ActionForm } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  approveAccessRequestAction,
  changeMemberRoleAction,
  createUserAction,
  inviteUserAction,
  rejectAccessRequestAction,
  removeMemberAction,
  resetPasswordAction,
  revokeInvitationAction,
  toggleMemberActiveAction,
} from "@/server/actions/users";

export const dynamic = "force-dynamic";

const selectCls =
  "border-input bg-background h-8 w-full rounded-lg border px-2 text-sm focus-visible:ring-ring/50 focus-visible:ring-3 outline-none";

const ROLE_OPTIONS = [
  { value: "ADMIN", label: "Administrador" },
  { value: "AGENT", label: "Agente" },
  { value: "VIEWER", label: "Lector" },
] as const;

function RoleSelect({ name, defaultValue }: { name: string; defaultValue: string }) {
  return (
    <select name={name} defaultValue={defaultValue} className={selectCls}>
      {ROLE_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export default async function UsuariosPage() {
  const actor = await requireCapability("users:manage");
  const membership = actor.membership!;
  const [members, invitations, requests] = await Promise.all([
    listMembers(membership.businessId),
    listPendingInvitations(membership.businessId),
    listPendingAccessRequests(membership.businessId),
  ]);

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <Link href="/ajustes" className="text-muted-foreground inline-flex items-center gap-1.5 text-sm hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" />
          Ajustes
        </Link>
        <div>
          <h1 className="page-title">Usuarios y permisos</h1>
          <p className="page-sub">
            {membership.businessName}: quién entra, con qué rol y quién está esperando aprobación.
          </p>
        </div>
      </header>

      {/* ------------------------------ Miembros ----------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4" />
            Miembros
          </CardTitle>
          <CardDescription>
            El rol se aplica en la siguiente petición, sin cerrar sesión. El propietario solo se cambia desde la
            base de datos (ADR-0008).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Persona</TableHead>
                  <TableHead>Rol</TableHead>
                  <TableHead className="hidden md:table-cell">Acceso</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {members.map((member) => {
                  const isSelf = member.user.id === actor.id;
                  const isOwner = member.role === "OWNER";
                  return (
                    <TableRow key={member.id}>
                      <TableCell>
                        <p className="text-sm font-medium">
                          {member.user.name || member.user.email}
                          {isSelf ? <span className="text-muted-foreground ml-1 text-xs">(tú)</span> : null}
                        </p>
                        <p className="text-muted-foreground text-xs">{member.user.email}</p>
                      </TableCell>
                      <TableCell>
                        {isOwner ? (
                          <Badge variant="default">Propietario</Badge>
                        ) : (
                          <ActionForm
                            action={changeMemberRoleAction}
                            submitLabel="Guardar"
                            variant="ghost"
                            buttonSize="sm"
                            layout="inline"
                            className="max-w-56"
                          >
                            <input type="hidden" name="membershipId" value={member.id} />
                            <RoleSelect name="role" defaultValue={member.role} />
                          </ActionForm>
                        )}
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {member.user.isActive ? (
                            <Badge variant="secondary">Activo</Badge>
                          ) : (
                            <Badge variant="destructive">Desactivado</Badge>
                          )}
                          {member.user.googleSub ? <Badge variant="outline">Google</Badge> : null}
                          {member.user.passwordHash ? <Badge variant="outline">Contraseña</Badge> : null}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <ActionForm
                            action={resetPasswordAction}
                            submitLabel={member.user.passwordHash ? "Resetear clave" : "Crear clave"}
                            variant="ghost"
                            buttonSize="sm"
                            layout="inline"
                          >
                            <input type="hidden" name="userId" value={member.user.id} />
                          </ActionForm>
                          {isSelf ? null : (
                            <>
                              <ActionForm
                                action={toggleMemberActiveAction}
                                submitLabel={member.user.isActive ? "Desactivar" : "Activar"}
                                variant="ghost"
                                buttonSize="sm"
                                layout="inline"
                              >
                                <input type="hidden" name="userId" value={member.user.id} />
                                <input type="hidden" name="active" value={member.user.isActive ? "false" : "true"} />
                              </ActionForm>
                              <ActionForm
                                action={removeMemberAction}
                                submitLabel="Quitar acceso"
                                variant="ghost"
                                buttonSize="sm"
                                layout="inline"
                              >
                                <input type="hidden" name="membershipId" value={member.id} />
                              </ActionForm>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* ----------------------------- Invitaciones -------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="h-4 w-4" />
            Invitar a alguien
          </CardTitle>
          <CardDescription>
            El enlace se muestra una sola vez y expira en 7 días. Cópialo y envíalo por WhatsApp o correo; la
            persona puede entrar con Google o crear una contraseña.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={inviteUserAction} submitLabel="Crear invitación" buttonSize="sm">
            <div className="grid gap-3 sm:grid-cols-[1fr,200px]">
              <div className="space-y-1.5">
                <Label htmlFor="inv-email">Correo</Label>
                <Input id="inv-email" name="email" type="email" placeholder="persona@correo.com" required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inv-role">Rol</Label>
                <RoleSelect name="role" defaultValue="AGENT" />
              </div>
            </div>
          </ActionForm>

          {invitations.length > 0 ? (
            <div className="mt-6 rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Invitación</TableHead>
                    <TableHead className="hidden sm:table-cell">Rol</TableHead>
                    <TableHead className="hidden md:table-cell">Expira</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invitations.map((invitation) => (
                    <TableRow key={invitation.id}>
                      <TableCell>
                        <p className="text-sm font-medium">{invitation.email}</p>
                        <p className="text-muted-foreground text-xs">
                          Invitó {invitation.invitedBy.name || invitation.invitedBy.email}
                        </p>
                      </TableCell>
                      <TableCell className="hidden sm:table-cell">
                        <Badge variant="secondary">{ROLE_LABEL[invitation.role]}</Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden text-xs md:table-cell">
                        {fmtDate(invitation.expiresAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <ActionForm
                          action={revokeInvitationAction}
                          submitLabel="Revocar"
                          variant="ghost"
                          buttonSize="sm"
                          layout="inline"
                        >
                          <input type="hidden" name="invitationId" value={invitation.id} />
                        </ActionForm>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* ------------------------------ Solicitudes -------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Inbox className="h-4 w-4" />
            Solicitudes de acceso
            {requests.length > 0 ? <Badge variant="default">{requests.length}</Badge> : null}
          </CardTitle>
          <CardDescription>
            Personas que entraron con Google y todavía no tienen membresía. Mientras estén pendientes no ven
            ningún dato.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {requests.length === 0 ? (
            <p className="text-muted-foreground text-sm">No hay solicitudes pendientes.</p>
          ) : (
            <div className="space-y-3">
              {requests.map((request) => (
                <div key={request.id} className="rounded-lg border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{request.name || request.email}</p>
                      <p className="text-muted-foreground text-xs">
                        {request.email} · {fmtDate(request.createdAt)}
                      </p>
                      {request.message ? (
                        <p className="mt-2 max-w-prose text-sm whitespace-pre-line">{request.message}</p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <ActionForm
                        action={approveAccessRequestAction}
                        submitLabel="Aprobar"
                        buttonSize="sm"
                        layout="inline"
                        className="items-end"
                      >
                        <input type="hidden" name="requestId" value={request.id} />
                        <div className="w-52">
                          <label
                            className="text-muted-foreground mb-1 block text-xs"
                            htmlFor={`role-${request.id}`}
                          >
                            Rol al aprobar
                          </label>
                          <select
                            id={`role-${request.id}`}
                            name="role"
                            className={selectCls}
                            defaultValue="AGENT"
                          >
                            {ROLE_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label} — {ROLE_DESCRIPTION[option.value]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </ActionForm>
                      <ActionForm
                        action={rejectAccessRequestAction}
                        submitLabel="Rechazar"
                        variant="ghost"
                        buttonSize="sm"
                        layout="inline"
                      >
                        <input type="hidden" name="requestId" value={request.id} />
                      </ActionForm>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* --------------------------- Cuenta con clave ------------------------ */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4" />
            Crear cuenta con contraseña
          </CardTitle>
          <CardDescription>
            Respaldo para clínicas sin Google: crea la cuenta y muestra una contraseña temporal de un solo uso.
            La persona deberá cambiarla al entrar.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActionForm action={createUserAction} submitLabel="Crear cuenta" buttonSize="sm">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="u-email">Correo</Label>
                <Input id="u-email" name="email" type="email" placeholder="persona@correo.com" required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="u-name">Nombre</Label>
                <Input id="u-name" name="name" placeholder="Nombre y apellido" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="u-role">Rol</Label>
                <RoleSelect name="role" defaultValue="AGENT" />
              </div>
            </div>
          </ActionForm>
        </CardContent>
      </Card>

      <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
        <Mail className="h-3.5 w-3.5" />
        Todavía no hay envío de correo automático: los enlaces de invitación se comparten a mano.
      </p>
      <Link href="/ajustes" className={buttonVariants({ variant: "ghost", size: "sm" })}>
        Volver a Ajustes
      </Link>
    </div>
  );
}
