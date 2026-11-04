import Link from "next/link";
import { hhmm } from "@/lib/format";
import { ActionForm } from "@/components/action-form";
import { HoursEditor } from "@/components/hours-editor";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { removeAvatarAction, saveBehaviorAction } from "@/server/actions/behavior";
import { requireCapability } from "@/server/auth";
import { requireBehavior, listHours } from "@/server/business";

const selectCls =
  "border-input bg-background h-9 w-full rounded-lg border px-3 text-sm focus-visible:ring-ring/50 focus-visible:ring-3 outline-none";
const checkCls = "h-4 w-4 accent-[var(--primary)]";

export default async function ComportamientoPage() {
  await requireCapability("config:view");
  const { business, behavior } = await requireBehavior();
  const hourRows = (await listHours(business.id)).map((h) => ({
    day: h.day,
    open: hhmm(h.openMinutes),
    close: hhmm(h.closeMinutes),
  }));

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Comportamiento</h1>
          <p className="page-sub">
            Cómo habla el asistente de {business.name}: identidad, tono, límites y cuándo deja paso a una persona.
          </p>
        </div>
        <Link
          href="/comportamiento/prompt"
          className="border-input bg-background hover:bg-accent hover:text-accent-foreground inline-flex h-8 items-center justify-center rounded-lg border px-3 text-sm font-medium"
        >
          Ver el prompt completo
        </Link>
      </header>

      <ActionForm action={saveBehaviorAction} submitLabel="Guardar comportamiento">
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Identidad y tono */}
          <Card className="lg:col-span-1">
            <CardHeader>
              <CardTitle>Identidad</CardTitle>
              <CardDescription>Cómo se presenta el asistente en cada chat.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="assistantName">Nombre del asistente</Label>
                <Input id="assistantName" name="assistantName" defaultValue={behavior.assistantName} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="avatarFile">Avatar (imagen, máx. 512 KB)</Label>
                {behavior.avatarAssetId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src="/api/avatar"
                    alt="Avatar actual del asistente"
                    className="bg-muted h-14 w-14 rounded-full object-cover"
                  />
                ) : null}
                <Input id="avatarFile" name="avatarFile" type="file" accept="image/*" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tone">Tono</Label>
                <select id="tone" name="tone" defaultValue={behavior.tone} className={selectCls}>
                  <option value="CERCANO">Cercano y amable</option>
                  <option value="PROFESIONAL">Profesional y correcto</option>
                  <option value="DIRECTO">Directo, al grano</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="welcome">Saludo inicial</Label>
                <Textarea
                  id="welcome"
                  name="welcome"
                  rows={3}
                  defaultValue={behavior.welcome}
                  placeholder="¡Hola! Soy Lumen, la asistente de la clínica…"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="offHoursMode">Fuera de horario</Label>
                <select id="offHoursMode" name="offHoursMode" defaultValue={behavior.offHoursMode} className={selectCls}>
                  <option value="ATENDER">Seguir atendiendo y agendar para otro día</option>
                  <option value="SOLO_RECADO">Solo tomar el recado (no agenda)</option>
                </select>
              </div>
            </CardContent>
          </Card>

          {/* Pedidos y límites */}
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Instrucciones y límites</CardTitle>
              <CardDescription>
                Una línea por regla. Conviene escribir «tú» en primera persona, mirando al asistente.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="instructions">Instrucciones</Label>
                  <Textarea
                    id="instructions"
                    name="instructions"
                    rows={7}
                    defaultValue={behavior.instructions}
                    placeholder={"- Saluda con brevedad y ofrece agendar.\n- Las citas se confirman día y hora con el cliente.\n- …"}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="neverDo">Qué nunca debe hacer</Label>
                  <Textarea
                    id="neverDo"
                    name="neverDo"
                    rows={7}
                    defaultValue={behavior.neverDo}
                    placeholder={"- Nunca inventes precios ni horarios.\n- Nunca des consejos médicos.\n- …"}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Horario de atención</Label>
                <HoursEditor initial={hourRows} />
              </div>
            </CardContent>
          </Card>

          {/* Handoff */}
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>Cuándo pasar a una persona</CardTitle>
              <CardDescription>
                Al activarse el traspaso, el asistente se retira del chat al instante y todo queda en la bandeja de
                Conversaciones.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-2">
              <label className="flex items-center gap-2.5 text-sm">
                <input type="checkbox" name="handoffQueja" defaultChecked={behavior.handoffQueja} className={checkCls} />
                Una queja explícita sobre el servicio
              </label>
              <label className="flex items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  name="handoffUrgencia"
                  defaultChecked={behavior.handoffUrgencia}
                  className={checkCls}
                />
                Una urgencia (dolor fuerte, accidente, algo que no debe esperar)
              </label>
              <label className="flex items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  name="handoffPideHumano"
                  defaultChecked={behavior.handoffPideHumano}
                  className={checkCls}
                />
                Que el cliente pida hablar con una persona
              </label>
              <label className="flex items-center gap-2.5 text-sm">
                <input type="checkbox" name="handoffNoSabe" defaultChecked={behavior.handoffNoSabe} className={checkCls} />
                Una pregunta importante que no está en el conocimiento
              </label>
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor="handoffRegla">Regla adicional (opcional)</Label>
                <Textarea
                  id="handoffRegla"
                  name="handoffRegla"
                  rows={2}
                  defaultValue={behavior.handoffRegla}
                  placeholder="Si el cliente menciona dolor desde hace más de dos días, pásalo con una persona de inmediato."
                />
              </div>
            </CardContent>
          </Card>
        </div>
      </ActionForm>

      {behavior.avatarAssetId ? (
        <ActionForm
          action={removeAvatarAction}
          submitLabel="Quitar avatar"
          variant="outline"
          buttonSize="sm"
          layout="inline"
        />
      ) : null}
    </div>
  );
}
