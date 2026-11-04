import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/db";
import { buildSystemPrompt } from "@/server/prompt";
import { requireCapability } from "@/server/auth";
import { requireBehavior, listHours } from "@/server/business";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { initCap } from "@/lib/format";

export default async function PromptPage() {
  await requireCapability("config:view");
  const { business, behavior } = await requireBehavior();
  const [hours, services, faqs] = await Promise.all([
    listHours(business.id),
    prisma.service.findMany({ where: { businessId: business.id }, orderBy: { name: "asc" } }),
    prisma.faq.findMany({ where: { businessId: business.id }, orderBy: { order: "asc" } }),
  ]);

  const prompt = buildSystemPrompt({ business, behavior, hours, services, faqs });

  return (
    <div className="space-y-4">
      <Link
        href="/comportamiento"
        className="text-muted-foreground inline-flex items-center gap-1.5 text-sm hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Volver a Comportamiento
      </Link>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <CardTitle>Prompt del asistente</CardTitle>
            <Badge variant="secondary">{initCap(business.name)}</Badge>
          </div>
          <CardDescription>
            Esto es exactamente lo que recibe el modelo como instrucciones base en cada conversación, junto con los
            mensajes del cliente.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <pre className="scroll-thin max-h-[70vh] overflow-y-auto rounded-lg bg-muted/60 p-4 font-mono text-[13px] leading-relaxed whitespace-pre-wrap">
            {prompt}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
