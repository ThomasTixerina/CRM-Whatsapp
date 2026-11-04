import { Inbox } from "lucide-react";
import { requireCapability } from "@/server/auth";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default async function ConversacionesPage() {
  await requireCapability("inbox:view");
  return (
    <div className="space-y-6">
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Conversaciones</h1>
          <p className="page-sub">La bandeja compartida: chats atendidos por el asistente y traspasos a personas.</p>
        </div>
        <Badge variant="outline">Fase 2</Badge>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Bandeja</CardTitle>
          <CardDescription>Aquí aparecerán las conversaciones por canal, con su estado de atención.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed py-12">
            <Inbox className="h-10 w-10" />
            <p className="text-sm font-medium text-foreground">Aún no hay conversaciones</p>
            <p className="max-w-md text-center text-xs leading-relaxed">
              Cuando el motor de conversaciones se active (fase 2), verás aquí cada chat con su historial, el cliente
              atendido y, si un humano tomó el control, quién lo está haciendo.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
