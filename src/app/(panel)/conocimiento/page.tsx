import { fmtMoney } from "@/lib/format";
import { createBusinessAction, faqCreateAction, faqDeleteAction, faqUpdateAction, saveBusinessInfoAction, serviceCreateAction, serviceDeleteAction, serviceUpdateAction } from "@/server/actions/knowledge";
import { requireAdmin } from "@/server/auth";
import { ActionForm } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { prisma } from "@/lib/db";
import { ImportWeb } from "./import-web";

const selectCls =
  "border-input bg-background h-9 w-full rounded-lg border px-3 text-sm focus-visible:ring-ring/50 focus-visible:ring-3 outline-none";
const checkCls = "h-4 w-4 accent-[var(--primary)]";

export default async function ConocimientoPage() {
  await requireAdmin();
  const business = await prisma.business.findFirst({ orderBy: { createdAt: "asc" } });

  if (!business) {
    return (
      <div className="mx-auto max-w-xl space-y-6">
        <header>
          <h1 className="page-title">Conocimiento</h1>
          <p className="page-sub">Primero crea el negocio; después llenas su conocimiento aquí.</p>
        </header>
        <Card>
          <CardHeader>
            <CardTitle>Crea el negocio</CardTitle>
            <CardDescription>Esta instalación atiende un solo negocio.</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={createBusinessAction} submitLabel="Crear negocio">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="name">Nombre del negocio</Label>
                  <Input id="name" name="name" placeholder="Clínica Dental Lumen" required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="focus">De qué se trata (dos o tres frases)</Label>
                  <Textarea
                    id="focus"
                    name="focus"
                    rows={3}
                    placeholder="Clínica dental con atención por cita en la colonia Roma, CDMX."
                  />
                </div>
              </div>
            </ActionForm>
          </CardContent>
        </Card>
      </div>
    );
  }

  const [services, faqs] = await Promise.all([
    prisma.service.findMany({ where: { businessId: business.id }, orderBy: [{ active: "desc" }, { name: "asc" }] }),
    prisma.faq.findMany({ where: { businessId: business.id }, orderBy: { order: "asc" } }),
  ]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="page-title">Conocimiento</h1>
        <p className="page-sub">Todo lo que el asistente sabe de {business.name} y de lo que puede hablar sin inventar.</p>
      </header>

      <ImportWeb />

      <ActionForm action={saveBusinessInfoAction} submitLabel="Guardar datos del negocio">
        <Card>
          <CardHeader>
            <CardTitle>Datos del negocio</CardTitle>
            <CardDescription>Lo básico que el asistente repite cuando preguntan dónde y cómo llegar.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="biz-name">Nombre</Label>
              <Input id="biz-name" name="name" defaultValue={business.name} required />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="biz-focus">De qué se trata</Label>
              <Textarea id="biz-focus" name="focus" rows={3} defaultValue={business.focus} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="biz-address">Dirección</Label>
              <Input id="biz-address" name="address" defaultValue={business.address} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="biz-phone">Teléfono</Label>
              <Input id="biz-phone" name="phone" defaultValue={business.phone} placeholder="+52 55 …" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="biz-website">Sitio web</Label>
              <Input id="biz-website" name="website" defaultValue={business.website} placeholder="https://…" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="biz-privacy">Enlace de aviso de privacidad</Label>
              <Input id="biz-privacy" name="privacyUrl" defaultValue={business.privacyUrl} placeholder="https://…/privacidad" />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="biz-extra">Conocimiento adicional</Label>
              <Textarea
                id="biz-extra"
                name="extraKnowledge"
                rows={4}
                defaultValue={business.extraKnowledge}
                placeholder="Notas libres: formas de pago, cómo se llega, quiénes atienden, reglas internas…"
              />
            </div>
          </CardContent>
        </Card>
      </ActionForm>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle>Servicios</CardTitle>
              <CardDescription>Lo que se puede pedir por el chat, con duración estimada y precio.</CardDescription>
            </div>
            <Badge variant="secondary">{services.filter((s) => s.active).length} activos</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {services.map((s) => (
            <div key={s.id} className="rounded-lg border p-3">
              <ActionForm action={serviceUpdateAction} submitLabel="Guardar" buttonSize="sm" className="space-y-3">
                <input type="hidden" name="serviceId" value={s.id} />
                <div className="grid gap-3 md:grid-cols-4">
                  <div className="space-y-1 md:col-span-2">
                    <Label>Nombre</Label>
                    <Input name="name" defaultValue={s.name} />
                  </div>
                  <div className="space-y-1">
                    <Label>Duración (min)</Label>
                    <Input type="number" name="durationMinutes" min={5} defaultValue={s.durationMinutes} />
                  </div>
                  <div className="space-y-1">
                    <Label>Precio</Label>
                    <select name="priceKind" defaultValue={s.priceKind} className={selectCls}>
                      <option value="FIJO">Fijo</option>
                      <option value="DESDE">Desde</option>
                      <option value="CONSULTAR">Se dice al confirmar</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label>Monto (MXN)</Label>
                    <Input
                      name="priceCents"
                      inputMode="decimal"
                      placeholder="450"
                      defaultValue={s.priceCents != null ? (s.priceCents / 100).toFixed(2) : ""}
                    />
                  </div>
                  <div className="flex items-end gap-2 pb-1 text-sm">
                    <input type="checkbox" name="requiresEvaluation" defaultChecked={s.requiresEvaluation} className={checkCls} id={`eval-${s.id}`} />
                    <Label htmlFor={`eval-${s.id}`} className="mb-0 font-normal">
                      Requiere valoración previa
                    </Label>
                  </div>
                  <div className="flex items-end gap-2 pb-1 text-sm">
                    <input type="checkbox" name="active" defaultChecked={s.active} className={checkCls} id={`act-${s.id}`} />
                    <Label htmlFor={`act-${s.id}`} className="mb-0 font-normal">
                      Activo
                    </Label>
                  </div>
                  {s.priceCents != null ? (
                    <p className="text-muted-foreground self-end pb-1 text-xs md:col-span-2">Hoy: {fmtMoney(s.priceCents, business.currency)}</p>
                  ) : (
                    <p className="text-muted-foreground self-end pb-1 text-xs md:col-span-2">Sin monto: «se dice al confirmar».</p>
                  )}
                  <div className="space-y-1 md:col-span-4">
                    <Label>Descripción</Label>
                    <Textarea name="description" rows={2} defaultValue={s.description} />
                  </div>
                </div>
              </ActionForm>
              <ActionForm
                action={serviceDeleteAction}
                submitLabel="Eliminar"
                variant="ghost"
                buttonSize="sm"
                layout="inline"
              >
                <input type="hidden" name="serviceId" value={s.id} />
              </ActionForm>
            </div>
          ))}

          <div className="rounded-lg border border-dashed p-3">
            <p className="text-muted-foreground mb-3 text-sm">Agregar un servicio nuevo:</p>
            <ActionForm action={serviceCreateAction} submitLabel="Agregar servicio" buttonSize="sm" className="space-y-3">
              <div className="grid gap-3 md:grid-cols-4">
                <div className="space-y-1 md:col-span-2">
                  <Label>Nombre</Label>
                  <Input name="name" placeholder="Limpieza dental" required />
                </div>
                <div className="space-y-1">
                  <Label>Duración (min)</Label>
                  <Input type="number" name="durationMinutes" min={5} defaultValue={30} />
                </div>
                <div className="space-y-1">
                  <Label>Precio</Label>
                  <select name="priceKind" defaultValue="DESDE" className={selectCls}>
                    <option value="FIJO">Fijo</option>
                    <option value="DESDE">Desde</option>
                    <option value="CONSULTAR">Se dice al confirmar</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Monto (MXN)</Label>
                  <Input name="priceCents" inputMode="decimal" placeholder="450" />
                </div>
                <div className="flex items-end gap-2 pb-1 text-sm">
                  <input type="checkbox" name="requiresEvaluation" className={checkCls} id="eval-new" />
                  <Label htmlFor="eval-new" className="mb-0 font-normal">
                    Requiere valoración previa
                  </Label>
                </div>
                <div className="flex items-end gap-2 pb-1 text-sm">
                  <input type="checkbox" name="active" defaultChecked className={checkCls} id="act-new" />
                  <Label htmlFor="act-new" className="mb-0 font-normal">
                    Activo
                  </Label>
                </div>
                <div className="space-y-1 md:col-span-4">
                  <Label>Descripción</Label>
                  <Textarea name="description" rows={2} placeholder="Una frase que explique el servicio en palabras del asistente." />
                </div>
              </div>
            </ActionForm>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle>Preguntas frecuentes</CardTitle>
              <CardDescription>Respuestas literales que el asistente usa casi palabra por palabra.</CardDescription>
            </div>
            <Badge variant="secondary">{faqs.length}</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {faqs.map((f) => (
            <div key={f.id} className="rounded-lg border p-3">
              <ActionForm action={faqUpdateAction} submitLabel="Guardar" buttonSize="sm" className="space-y-3">
                <input type="hidden" name="faqId" value={f.id} />
                <div className="space-y-1">
                  <Label>Pregunta</Label>
                  <Input name="question" defaultValue={f.question} />
                </div>
                <div className="space-y-1">
                  <Label>Respuesta</Label>
                  <Textarea name="answer" rows={3} defaultValue={f.answer} />
                </div>
              </ActionForm>
              <ActionForm action={faqDeleteAction} submitLabel="Eliminar" variant="ghost" buttonSize="sm" layout="inline">
                <input type="hidden" name="faqId" value={f.id} />
              </ActionForm>
            </div>
          ))}

          <div className="rounded-lg border border-dashed p-3">
            <p className="text-muted-foreground mb-3 text-sm">Agregar una pregunta nueva:</p>
            <ActionForm action={faqCreateAction} submitLabel="Agregar pregunta" buttonSize="sm" className="space-y-3">
              <div className="space-y-1">
                <Label>Pregunta</Label>
                <Input name="question" placeholder="¿Atienden niños?" required />
              </div>
              <div className="space-y-1">
                <Label>Respuesta</Label>
                <Textarea name="answer" rows={3} placeholder="Sí, desde los 3 años; la primera visita es breve…" required />
              </div>
            </ActionForm>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}