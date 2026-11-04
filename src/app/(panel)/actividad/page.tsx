import { ScrollText } from "lucide-react";
import { requireCapability } from "@/server/auth";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default async function ActividadPage() {
  await requireCapability("activity:view");
  return (
    <div className="space-y-6">
      <header className="flex items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Actividad</h1>
          <p className="page-sub">
            El registro técnico: fallos de entrega, cambios de configuración y aviso de datos sensibles eliminados por
            retención.
          </p>
        </div>
        <Badge variant="outline">Fase 2</Badge>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Registro</CardTitle>
          <CardDescription>Sin contenido de mensajes ni datos personales: solo lo técnico y accionable.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed py-12">
            <ScrollText className="h-10 w-10" />
            <p className="text-sm font-medium text-foreground">Sin eventos todavía</p>
            <p className="max-w-md text-center text-xs leading-relaxed">
              Aquí verás, por ejemplo: un mensaje que no se entregó por webhook mal configurado, un cambio de modelo o
              un aviso de que la conversación de un cliente se purgó al vencer la retención.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
