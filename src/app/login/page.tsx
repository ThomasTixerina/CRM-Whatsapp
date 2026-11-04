import { prisma } from "@/lib/db";
import { isGoogleAuthConfigured } from "@/server/auth/google";
import { LoginForm } from "./login-form";

// La página de login lee los ajustes de la agencia de la base de datos; no se
// puede prerenderar estáticamente sin conexión activa ni tampoco tiene sentido
// cachear este contenido.
export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  google: "No se pudo completar el acceso con Google. Inténtalo de nuevo.",
  "google-expirado": "La sesión de Google expiró antes de terminar. Inténtalo otra vez.",
  "google-cuenta": "Esa cuenta está desactivada o no puede entrar a esta instalación.",
  "google-no-config": "Google no está configurado en esta instalación. Usa tu contraseña.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const settings = await prisma.agencySettings.findUnique({
    where: { id: "main" },
    include: { logoAsset: { select: { id: true } } },
  });
  const agencyName = settings?.agencyName ?? "Atiende";
  const hasLogo = Boolean(settings?.logoAssetId);
  const googleEnabled = isGoogleAuthConfigured();
  const initialError = params.error
    ? (ERRORS[params.error] ?? ERRORS.google)
    : undefined;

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
      <LoginForm googleEnabled={googleEnabled} initialError={initialError} />
      <p className="text-muted-foreground mt-8 text-xs">Atiende · Panel de la agencia</p>
    </main>
  );
}
