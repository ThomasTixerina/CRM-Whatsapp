import { prisma } from "@/lib/db";
import { requireCapability } from "@/server/auth";
import { Badge } from "@/components/ui/badge";
import { Bubble, PhoneFrame } from "@/components/phone-frame";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default async function ProbarPage() {
  const user = await requireCapability("config:view");
  const business = await prisma.business.findUnique({
    where: { id: user.membership!.businessId },
    include: { behavior: { include: { avatarAsset: true } } },
  });
  const behavior = business?.behavior;
  const name = behavior?.assistantName ?? "Asistente";

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Probar</h1>
          <p className="page-sub">La referencia visual del canal: así se ve la conversación lado a lado.</p>
        </div>
        <Badge variant="secondary">Motor real en fase 2</Badge>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[auto,1fr]">
        <PhoneFrame
          header={
            <>
              {behavior?.avatarAssetId ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src="/api/avatar" alt={name} className="h-9 w-9 rounded-full object-cover" />
              ) : (
                <div className="bg-background/25 flex h-9 w-9 items-center justify-center rounded-full text-sm font-semibold">
                  {name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{name}</p>
                <p className="text-white/70 text-[11px]">en línea</p>
              </div>
            </>
          }
          footer={<p className="text-muted-foreground text-center text-xs">La simulación se activa en la fase 2.</p>}
        >
          <Bubble side="left" time="10:24 a. m.">
            {behavior?.welcome || "¡Hola! Soy el asistente virtual. ¿En qué te puedo ayudar?"}
          </Bubble>
          <Bubble side="right" time="10:25 a. m.">
            Hola, ¿qué precio tiene una limpieza dental?
          </Bubble>
          <Bubble side="left" time="10:25 a. m.">
            La limpieza va desde $450 y toma unos 45 minutos. ¿Te agendo para mañana a las 4:00 pm?
          </Bubble>
          <Bubble side="right" time="10:26 a. m.">
            Sí, va.
          </Bubble>
          <Bubble side="left" time="10:26 a. m.">
            Listo: mañana 16:00, Limpieza dental. Te envío el recordatorio la mañana de tu cita.
          </Bubble>
        </PhoneFrame>

        <Card>
          <CardHeader>
            <CardTitle>Qué verás aquí en las próximas fases</CardTitle>
            <CardDescription>La simulación real con tu configuración y el modelo elegido.</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            <ul className="space-y-2.5">
              <li className="flex items-start gap-2">
                <Badge className="mt-0.5 shrink-0" variant="secondary">Fase 2</Badge>
                <span>
                  Chatear de verdad con el asistente: responde con tu conocimiento, propone citas y deja paso a una
                  persona cuando toca.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Badge className="mt-0.5 shrink-0" variant="outline">Fase 4</Badge>
                <span>
                  Entrega real por WhatsApp: configura el número y la API key en Canales; las respuestas del
                  asistente salen con tu número de YCloud y los recordatorios usan plantilla si la ventana está
                  cerrada.
                </span>
              </li>
            </ul>
            <p className="text-muted-foreground mt-4 text-xs leading-relaxed">
              Las respuestas de esta pantalla usan las mismas fuentes que el chat real: Comportamiento (tono, límites,
              horarios) y Conocimiento (servicios, precios, preguntas).
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
