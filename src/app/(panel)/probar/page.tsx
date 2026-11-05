import Link from "next/link";
import { BookOpen, Bot, FlaskConical, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { prisma } from "@/lib/db";
import { requireCapability } from "@/server/auth";
import {
  getOrCreateTestConversation,
  listTestMessages,
  toTestMessage,
} from "@/server/probar";
import { TestChat } from "./test-chat";

export const dynamic = "force-dynamic";

export default async function ProbarPage() {
  const user = await requireCapability("inbox:reply");
  const businessId = user.membership!.businessId;

  const business = await prisma.business.findUnique({
    where: { id: businessId },
    include: { behavior: { include: { avatarAsset: true } } },
  });
  if (!business) {
    return (
      <div className="space-y-6">
        <header>
          <h1 className="page-title">Probar</h1>
          <p className="page-sub">No encontramos el negocio de tu membresía.</p>
        </header>
      </div>
    );
  }

  const conversation = await getOrCreateTestConversation({ businessId, userId: user.id });
  const [messages, serviceCount, faqCount] = await Promise.all([
    listTestMessages(conversation.id),
    prisma.service.count({ where: { businessId, active: true } }),
    prisma.faq.count({ where: { businessId } }),
  ]);

  const behavior = business.behavior;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Probar</h1>
          <p className="page-sub">
            Habla con el mismo asistente y el mismo conocimiento que atienden WhatsApp, sin tocar
            clientes reales.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="gap-1">
            <Sparkles className="h-3 w-3" />
            Simulador real
          </Badge>
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr),320px]">
        <TestChat
          initialMessages={messages.map(toTestMessage)}
          initialStatus={conversation.status}
          assistantName={behavior?.assistantName || "Asistente"}
          welcome={behavior?.welcome || ""}
          assistantOn={business.assistantOn}
          hasAvatar={Boolean(behavior?.avatarAssetId)}
        />

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Bot className="h-4 w-4" />
                Lo que está usando
              </CardTitle>
              <CardDescription>
                El simulador arma el mismo prompt que el canal real en cada mensaje.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Modelo</span>
                <code className="bg-muted rounded px-1.5 py-0.5 text-[11px]">
                  {business.aiModel}
                </code>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Conocimiento</span>
                <span className="text-right text-xs">
                  {serviceCount} servicios · {faqCount} preguntas
                </span>
              </div>
              <div className="grid gap-2 pt-1">
                <Link
                  href="/comportamiento"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Editar comportamiento
                </Link>
                <Link
                  href="/conocimiento"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Editar conocimiento
                </Link>
                <Link
                  href="/comportamiento/prompt"
                  className={buttonVariants({ variant: "ghost", size: "sm" })}
                >
                  Ver el prompt completo
                </Link>
              </div>
              <p className="text-muted-foreground text-xs leading-relaxed">
                Los cambios de comportamiento o conocimiento aplican al <strong>siguiente</strong>{" "}
                mensaje. No reescriben los mensajes que ya están en el hilo.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4" />
                Modo prueba
              </CardTitle>
              <CardDescription>Todo queda dentro de Atiende.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs leading-relaxed">
              <p className="flex items-start gap-2">
                <FlaskConical className="text-muted-foreground mt-0.5 h-3.5 w-3.5 shrink-0" />
                Esta conversación no aparece en la bandeja ni cuenta en métricas.
              </p>
              <p className="flex items-start gap-2">
                <BookOpen className="text-muted-foreground mt-0.5 h-3.5 w-3.5 shrink-0" />
                No envía WhatsApp y no escribe eventos en Google Calendar.
              </p>
              <p className="flex items-start gap-2">
                <ShieldCheck className="text-muted-foreground mt-0.5 h-3.5 w-3.5 shrink-0" />
                Las citas se confirman en simulación; el flujo de herramientas se prueba igual.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
