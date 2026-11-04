import { redirect } from "next/navigation";
import { CheckCircle2, Clock, MailX, ShieldAlert } from "lucide-react";
import { envConfig } from "@/lib/config";
import { requireSession } from "@/server/auth";
import { latestAccessRequestForEmail } from "@/server/identity";
import { logoutAction } from "@/server/actions/session";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AccessRequestForm } from "./request-form";

export const dynamic = "force-dynamic";

export default async function SolicitarAccesoPage() {
  const user = await requireSession();
  if (user.membership) redirect("/resumen");
  if (user.mustChangePassword) redirect("/cambiar-clave");

  const mode = envConfig().REGISTRATION_MODE;
  const request = await latestAccessRequestForEmail(user.email);
  const pending = request?.status === "PENDING";
  const rejected = request?.status === "REJECTED";
  const approved = request?.status === "APPROVED";

  return (
    <main className="bg-muted/40 flex min-h-screen flex-col items-center justify-center px-6 py-10">
      <div className="w-full max-w-md space-y-4">
        <div className="text-center">
          <h1 className="text-xl font-semibold tracking-tight">Solicitar acceso</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Entraste como <span className="font-medium">{user.email}</span>
          </p>
        </div>

        {pending ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Clock className="text-muted-foreground h-4 w-4" />
                Solicitud en revisión
              </CardTitle>
              <CardDescription>
                Un administrador de la clínica revisará tu solicitud. Mientras tanto no tienes acceso a ningún
                dato.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form action={logoutAction}>
                <Button type="submit" variant="outline" size="sm">
                  Usar otra cuenta
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : approved ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CheckCircle2 className="text-primary h-4 w-4" />
                Acceso aprobado
              </CardTitle>
              <CardDescription>
                Tu solicitud fue aprobada. Cierra sesión y vuelve a entrar para cargar tu membresía.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form action={logoutAction}>
                <Button type="submit" size="sm">
                  Cerrar sesión y volver a entrar
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : mode === "invite" ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldAlert className="h-4 w-4" />
                Acceso solo por invitación
              </CardTitle>
              <CardDescription>
                Esta instalación no acepta solicitudes abiertas. Pide al administrador de la clínica que te
                envíe una invitación a <span className="font-medium">{user.email}</span>.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form action={logoutAction}>
                <Button type="submit" variant="outline" size="sm">
                  Usar otra cuenta
                </Button>
              </form>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <MailX className="h-4 w-4" />
                {rejected ? "Tu solicitud anterior no fue aprobada" : "Cuéntanos quién eres"}
              </CardTitle>
              <CardDescription>
                {rejected
                  ? "Puedes enviar una solicitud nueva. El administrador verá el motivo que escribas."
                  : "Tu cuenta está verificada. Falta que un administrador apruebe el acceso a la clínica."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <AccessRequestForm defaultName={user.name} />
              <form action={logoutAction}>
                <Button type="submit" variant="ghost" size="sm">
                  Usar otra cuenta
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </main>
  );
}
