import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { envConfig } from "@/lib/config";
import { initCap } from "@/lib/format";
import { Bubble, PhoneFrame } from "@/components/phone-frame";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

/**
 * Demo pública del asistente: una simulación sin backend ("sin motor" en fase
 * 1). Solo accesible cuando la instalación se cargó con datos de muestra
 * (SEED_DEMO) o se activó DEMO_MODE.
 */
export default async function DemoPage() {
  const env = envConfig();
  const allowed = env.SEED_DEMO === "true" || env.DEMO_MODE === "true";
  if (!allowed) notFound();

  const business = await prisma.business.findFirst({ include: { behavior: true } });
  const name = business?.behavior?.assistantName ?? "Asistente";
  const welcome = business?.behavior?.welcome || "¡Hola! ¿En qué te puedo ayudar?";

  return (
    <main className="bg-muted/40 flex min-h-screen flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="text-center">
        <h1 className="text-xl font-semibold tracking-tight">{initCap(business?.name ?? "Atiende")}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Ejemplo del asistente atendiéndonos por WhatsApp
        </p>
      </div>

      <PhoneFrame
        header={
          <>
            <div className="bg-background/25 flex h-9 w-9 items-center justify-center rounded-full text-sm font-semibold">
              {name.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{name}</p>
              <p className="text-white/70 text-[11px]">en línea</p>
            </div>
            <Badge variant="secondary" className="text-[10px]">
              Demo
            </Badge>
          </>
        }
        footer={
          <input
            disabled
            placeholder="Escribe un mensaje…"
            className="border-input bg-background text-muted-foreground h-9 w-full rounded-full border px-4 text-sm"
          />
        }
      >
        <Bubble side="left" time="08:30">
          {welcome}
        </Bubble>
        <Bubble side="right" time="08:31">
          Hola, ¿cómo me queda una primera visita?
        </Bubble>
        <Bubble side="left" time="08:31">
          La primera visita dura unos 30 minutos y ahí la dentista te dice qué necesitas y cuánto puede costar tu
          tratamiento. ¿Te agendo para hoy?
        </Bubble>
      </PhoneFrame>

      <p className="text-muted-foreground max-w-sm text-center text-xs leading-relaxed">
        Esta demo es estática en la fase 1. Con el motor de conversaciones (fase 2) responde de verdad con la
        configuración del negocio y guarda la conversación en el panel.
      </p>
    </main>
  );
}
