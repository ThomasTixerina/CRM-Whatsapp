import { prisma } from "@/lib/db";
import { hasCapability, ROLE_LABEL } from "@/lib/permissions";
import { requireUser } from "@/server/auth";
import { logoutAction } from "@/server/actions/session";
import { PanelNav } from "@/components/panel-nav";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { LogOut } from "lucide-react";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const canViewConfig = hasCapability(user.role, "config:view");
  const canManageUsers = hasCapability(user.role, "users:manage");
  const canTest = hasCapability(user.role, "inbox:reply");
  const canViewAgenda = hasCapability(user.role, "appointments:view");
  const canViewContacts = hasCapability(user.role, "contacts:view");
  const settings = await prisma.agencySettings.findUnique({ where: { id: "main" } });
  const agencyName = settings?.agencyName ?? "Atiende";
  const hasLogo = Boolean(settings?.logoAssetId);

  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div className="bg-background min-h-screen">
      <aside className="bg-sidebar/95 border-sidebar-border fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r md:flex">
        <div className="flex items-center gap-2.5 px-5 py-5">
          {hasLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/api/logo" alt={agencyName} className="h-8 w-8 rounded-lg object-contain" />
          ) : (
            <div className="bg-primary text-primary-foreground flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold">
              {agencyName.slice(0, 1).toUpperCase()}
            </div>
          )}
          <span className="text-[15px] leading-tight font-semibold tracking-tight">{agencyName}</span>
        </div>
        <PanelNav
          canViewConfig={canViewConfig}
          canManageUsers={canManageUsers}
          canTest={canTest}
          canViewAgenda={canViewAgenda}
          canViewContacts={canViewContacts}
        />
        <div className="mt-auto px-4 pb-5">
          <Separator className="mb-3" />
          <div className="flex items-center gap-2.5">
            <Avatar className="h-8 w-8">
              <AvatarFallback className="bg-secondary text-secondary-foreground text-xs font-semibold">
                {initials || user.email[0]!.toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">{user.name}</p>
              <p className="text-muted-foreground truncate text-[11px]">
                {user.role ? ROLE_LABEL[user.role] : "Sin acceso"}
              </p>
            </div>
            <form action={logoutAction}>
              <Button variant="ghost" size="icon" title="Cerrar sesión">
                <LogOut className="h-4 w-4" />
              </Button>
            </form>
          </div>
          {canViewConfig ? null : (
            <Badge variant="secondary" className="mt-3 w-full justify-center">
              Modo operación
            </Badge>
          )}
        </div>
      </aside>

      {/* Barra móvil */}
      <header className="bg-sidebar sticky top-0 z-30 flex items-center justify-between border-b px-4 py-2.5 md:hidden">
        <div className="flex items-center gap-2">
          {hasLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/api/logo" alt={agencyName} className="h-7 w-7 rounded-md object-contain" />
          ) : (
            <div className="bg-primary text-primary-foreground flex h-7 w-7 items-center justify-center rounded-md text-xs font-bold">
              {agencyName.slice(0, 1).toUpperCase()}
            </div>
          )}
          <span className="text-sm font-semibold">{agencyName}</span>
        </div>
        <form action={logoutAction}>
          <Button variant="ghost" size="icon" title="Cerrar sesión">
            <LogOut className="h-4 w-4" />
          </Button>
        </form>
      </header>
      <main className="md:pl-64">
        <div className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-10">{children}</div>
      </main>
    </div>
  );
}
