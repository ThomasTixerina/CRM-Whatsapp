import { prisma } from "@/lib/db";
import { LoginForm } from "./login-form";

// La página de login lee los ajustes de la agencia de la base de datos; no se
// puede prerenderar estáticamente sin conexión activa ni tampoco tiene sentido
// cachear este contenido.
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const settings = await prisma.agencySettings.findUnique({
    where: { id: "main" },
    include: { logoAsset: { select: { id: true } } },
  });
  const agencyName = settings?.agencyName ?? "Atiende";
  const hasLogo = Boolean(settings?.logoAssetId);

  return (
    <main className="bg-muted/40 flex min-h-screen flex-col items-center justify-center px-6">
      <div className="mb-6 flex items-center gap-3">
        {hasLogo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src="/api/logo" alt={agencyName} className="h-10 w-10 rounded-lg object-contain" />
        ) : (
          <div className="bg-primary text-primary-foreground flex h-10 w-10 items-center justify-center rounded-lg text-lg font-bold">
            {agencyName.slice(0, 1).toUpperCase()}
          </div>
        )}
        <span className="text-lg font-semibold tracking-tight">{agencyName}</span>
      </div>
      <LoginForm />
      <p className="text-muted-foreground mt-8 text-xs">Atiende · Panel de la agencia</p>
    </main>
  );
}
