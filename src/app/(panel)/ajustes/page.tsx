import { keyStatus } from "@/server/openrouter";
import { compatibleModels } from "@/server/openrouter";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/server/auth";
import { ActionForm } from "@/components/action-form";
import { ModelPicker } from "@/components/model-picker";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { createBusinessAction } from "@/server/actions/knowledge";
import {
  createUserAction,
  deleteUserIdAction,
  refreshModelsAction,
  removeLogoAction,
  resetPasswordAction,
  saveAgencyAction,
  saveGeneralAction,
} from "@/server/actions/settings";

const selectCls =
  "border-input bg-background h-9 w-full rounded-lg border px-3 text-sm focus-visible:ring-ring/50 focus-visible:ring-3 outline-none";

const ZONES: Array<{ value: string; label: string }> = [
  { value: "America/Mexico_City", label: "Ciudad de México / Monterrey (UTC−6)" },
  { value: "America/Cancun", label: "Cancún (UTC−5)" },
  { value: "America/Merida", label: "Mérida (UTC−6)" },
  { value: "America/Hermosillo", label: "Hermosillo (UTC−7)" },
  { value: "America/Tijuana", label: "Tijuana (UTC−8)" },
  { value: "America/Chihuahua", label: "Chihuahua (UTC−6)" },
  { value: "America/Ojinaga", label: "Ojinaga (UTC−6)" },
  { value: "America/Bahia_Banderas", label: "Bahía de Banderas (UTC−7)" },
];

export default async function AjustesPage() {
  const user = await requireAdmin();
  const business = await prisma.business.findFirst({ orderBy: { createdAt: "asc" } });
  const settings = await prisma.agencySettings.findUnique({ where: { id: "main" } });
  const users = await prisma.user.findMany({ orderBy: [{ role: "desc" }, { email: "asc" }] });
  const [models, key] = await Promise.all([compatibleModels(), keyStatus()]);
  const agencyName = settings?.agencyName ?? "Atiende";

  return (
    <div className="space-y-6">
      <header>
        <h1 className="page-title">Ajustes</h1>
        <p className="page-sub">Configuración general de la instalación y del asistente.</p>
      </header>

      {!business ? (
        <Card>
          <CardHeader>
            <CardTitle>Crea el negocio primero</CardTitle>
            <CardDescription>Un negocio por instalación; después puedes volver a las demás secciones.</CardDescription>
          </CardHeader>
          <CardContent>
            <ActionForm action={createBusinessAction} submitLabel="Crear negocio" className="max-w-md space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="new-name">Nombre del negocio</Label>
                <Input id="new-name" name="name" placeholder="Clínica Dental Lumen" required />
              </div>
            </ActionForm>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* ---------------------------- General ---------------------------- */}
          <Card>
            <CardHeader>
              <CardTitle>General</CardTitle>
              <CardDescription>Datos de contacto y ubicación que el asistente repite en los chats.</CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={saveGeneralAction} submitLabel="Guardar general">
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="gen-name">Nombre del negocio</Label>
                    <Input id="gen-name" name="name" defaultValue={business.name} required />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gen-tz">Zona horaria</Label>
                    <select id="gen-tz" name="timezone" defaultValue={business.timezone} className={selectCls}>
                      {ZONES.some((z) => z.value === business.timezone) ? null : (
                        <option value={business.timezone}>{business.timezone}</option>
                      )}
                      {ZONES.map((z) => (
                        <option key={z.value} value={z.value}>
                          {z.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gen-address">Dirección</Label>
                    <Input id="gen-address" name="address" defaultValue={business.address} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gen-phone">Teléfono</Label>
                    <Input id="gen-phone" name="phone" defaultValue={business.phone} placeholder="+52 55 …" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gen-website">Sitio web</Label>
                    <Input id="gen-website" name="website" defaultValue={business.website} placeholder="https://…" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="gen-privacy">Aviso de privacidad</Label>
                    <Input id="gen-privacy" name="privacyUrl" defaultValue={business.privacyUrl} placeholder="https://…" />
                  </div>
                </div>
              </ActionForm>
            </CardContent>
          </Card>

          {/* ------------------------------- IA ------------------------------ */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Inteligencia artificial</CardTitle>
                  <CardDescription>Cerebro conversacional del asistente (vía OpenRouter).</CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  {key.configured ? (
                    key.unlimited ? (
                      <Badge variant="secondary">Clave lista · usar ilimitado</Badge>
                    ) : key.balance != null ? (
                      <Badge variant="secondary">Saldo ≈ US$ {key.balance.toFixed(2)}</Badge>
                    ) : (
                      <Badge variant="secondary">Clave lista</Badge>
                    )
                  ) : (
                    <Badge variant="destructive">Sin clave</Badge>
                  )}
                  {key.error ? <Badge variant="outline">{key.error}</Badge> : null}
                </div>
              </div>
            </CardHeader>
            <CardContent className="grid gap-6 md:grid-cols-2">
              <div>
                <ModelPicker models={models} current={business.aiModel} />
              </div>
              <div className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  El modelo elegido hace las siguientes capacidades posibles:
                </p>
                <ul className="text-muted-foreground space-y-1.5">
                  <li>• Entender lo que pide el cliente y responder con tu conocimiento.</li>
                  <li>• Decidir cuándo proponer citas y cuándo pasar a una persona.</li>
                  <li>• Extraer datos del sitio del negocio al importarlos (Conocimiento).</li>
                </ul>
                <p className="text-muted-foreground">
                  {key.configured
                    ? "La clave se leyó de .env; el saldo se consulta con OpenRouter al abrir esta página."
                    : "Sin clave en .env, el asistente y la importación web no responden. Pega tu OPENROUTER_API_KEY en .env y reinicia."}
                </p>
                <ActionForm action={refreshModelsAction} submitLabel="Actualizar catálogo" variant="outline" buttonSize="sm">
                  <p className="text-muted-foreground mb-1 text-xs">
                    {models.length > 0 ? `Catálogo guardado: ${models.length} modelos con herramientas.` : "Sin catálogo guardado."}
                  </p>
                </ActionForm>
              </div>
            </CardContent>
          </Card>

          {/* ------------------------------ Marca ----------------------------- */}
          <Card>
            <CardHeader>
              <CardTitle>Marca</CardTitle>
              <CardDescription>
                Nombre y logo de tu agencia: es lo que ven tus clientes al abrir el panel.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ActionForm action={saveAgencyAction} submitLabel="Guardar marca">
                <div className="flex flex-wrap items-center gap-6">
                  <div className="flex items-center gap-3">
                    {settings?.logoAssetId ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src="/api/logo" alt="Logo actual" className="bg-muted h-14 w-14 rounded-lg object-contain" />
                    ) : (
                      <div className="bg-primary text-primary-foreground flex h-14 w-14 items-center justify-center rounded-lg text-xl font-bold">
                        {agencyName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="space-y-3">
                    <div className="w-64 space-y-1.5">
                      <Label htmlFor="agencyName">Nombre de la agencia</Label>
                      <Input id="agencyName" name="agencyName" defaultValue={agencyName} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="logoFile">Logo (imagen, máx. 512 KB)</Label>
                      <Input id="logoFile" name="logoFile" type="file" accept="image/*" />
                    </div>
                  </div>
                </div>
              </ActionForm>
              {settings?.logoAssetId ? (
                <ActionForm
                  action={removeLogoAction}
                  submitLabel="Quitar logo"
                  variant="ghost"
                  buttonSize="sm"
                  layout="inline"
                />
              ) : null}
            </CardContent>
          </Card>
        </>
      )}

      {/* ---------------------------- Usuarios ---------------------------- */}
      <Card>
        <CardHeader>
          <CardTitle>Usuarios</CardTitle>
          <CardDescription>
            Perfiles con acceso al panel. Los miembros nuevos entran con una contraseña temporal.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Usuario</TableHead>
                  <TableHead className="hidden sm:table-cell">Rol</TableHead>
                  <TableHead className="hidden md:table-cell">Estado</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell>
                      <p className="text-sm font-medium">{u.name || u.email}</p>
                      <p className="text-muted-foreground text-xs">{u.email}</p>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <Badge variant={u.role === "ADMIN" ? "default" : "secondary"}>
                        {u.role === "ADMIN" ? "Administrador" : "Miembro"}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      {u.id === user.id ? (
                        <Badge variant="outline">Tú</Badge>
                      ) : u.mustChangePassword ? (
                        <Badge variant="outline">Contraseña temporal</Badge>
                      ) : (
                        <Badge variant="secondary">Activo</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <ActionForm
                          action={resetPasswordAction}
                          submitLabel="Resetear"
                          variant="ghost"
                          buttonSize="sm"
                          layout="inline"
                        >
                          <input type="hidden" name="userId" value={u.id} />
                        </ActionForm>
                        <ActionForm
                          action={deleteUserIdAction}
                          submitLabel="Eliminar"
                          variant="ghost"
                          buttonSize="sm"
                          layout="inline"
                        >
                          <input type="hidden" name="userId" value={u.id} />
                        </ActionForm>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="rounded-lg border border-dashed p-3">
            <p className="text-muted-foreground mb-3 text-sm">Agregar un usuario:</p>
            <ActionForm action={createUserAction} submitLabel="Crear usuario" buttonSize="sm">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="u-email">Correo</Label>
                  <Input id="u-email" name="email" type="email" placeholder="nomina@negocio.mx" required />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="u-name">Nombre</Label>
                  <Input id="u-name" name="name" placeholder="Nombre de pila" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="u-role">Rol</Label>
                  <select id="u-role" name="role" defaultValue="MEMBER" className={selectCls}>
                    <option value="MEMBER">Miembro (solo operación)</option>
                    <option value="ADMIN">Administrador</option>
                  </select>
                </div>
              </div>
            </ActionForm>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
