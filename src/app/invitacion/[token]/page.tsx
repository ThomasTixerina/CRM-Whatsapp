import Link from "next/link";
import { CheckCircle2, MailX } from "lucide-react";
import { getSessionUser } from "@/server/auth";
import { isGoogleAuthConfigured } from "@/server/auth/google";
import { logoutAction } from "@/server/actions/session";
import { findInvitationByToken, invitationIsUsable } from "@/server/identity";
import { ROLE_LABEL } from "@/lib/permissions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { InvitationPasswordForm } from "./password-form";
import { acceptInvitationAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function InvitacionPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  const invitation = await findInvitationByToken(token);

  if (!invitation || !invitationIsUsable(invitation)) {
    return (
      <main className="bg-muted/40 flex min-h-screen items-center justify-center px-6">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <MailX className="h-4 w-4" />
              Invitación no válida
            </CardTitle>
            <CardDescription>
              Este enlace ya fue usado, se revocó o expiró. Pide al administrador de la clínica una invitación
              nueva.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/login" className={buttonVariants({ variant: "outline", size: "sm" })}>
              Ir al inicio de sesión
            </Link>
          </CardContent>
        </Card>
      </main>
    );
  }

  const session = await getSessionUser();
  const sameEmail = session?.email.toLowerCase() === invitation.email.toLowerCase();

  return (
    <main className="bg-muted/40 flex min-h-screen items-center justify-center px-6 py-10">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-2">
          <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Invitación</p>
          <CardTitle className="text-xl">{invitation.business.name}</CardTitle>
          <CardDescription>
            Te invitaron a entrar como <Badge variant="secondary">{ROLE_LABEL[invitation.role]}</Badge> con el
            correo <span className="font-medium">{invitation.email}</span>.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error ? (
            <p className="text-destructive text-sm">
              No se pudo aceptar la invitación. Vuelve a abrir el enlace o pide uno nuevo.
            </p>
          ) : null}

          {session && !sameEmail ? (
            <>
              <p className="text-sm">
                Tienes la sesión de <span className="font-medium">{session.email}</span>. Para aceptar esta
                invitación necesitas entrar con <span className="font-medium">{invitation.email}</span>.
              </p>
              <form action={logoutAction}>
                <Button type="submit" variant="outline" size="sm">
                  Cerrar sesión y usar otro correo
                </Button>
              </form>
            </>
          ) : session && sameEmail && session.memberships.some((m) => m.businessId === invitation.businessId) ? (
            <>
              <p className="flex items-center gap-2 text-sm">
                <CheckCircle2 className="text-primary h-4 w-4" />
                Ya tienes acceso a este negocio.
              </p>
              <Link href="/resumen" className={buttonVariants({ size: "sm" })}>
                Ir al panel
              </Link>
            </>
          ) : session && sameEmail ? (
            <form action={acceptInvitationAction}>
              <input type="hidden" name="token" value={token} />
              <Button type="submit" className="w-full">
                Aceptar invitación
              </Button>
            </form>
          ) : (
            <InvitationPasswordForm
              token={token}
              defaultName=""
              googleEnabled={isGoogleAuthConfigured()}
            />
          )}
        </CardContent>
      </Card>
    </main>
  );
}
