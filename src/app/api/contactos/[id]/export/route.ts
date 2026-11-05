import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { hasCapability } from "@/lib/permissions";
import { getSessionUser } from "@/server/auth";
import { exportContactData } from "@/server/contacts";

export const dynamic = "force-dynamic";

// Acceso/portabilidad ARCO (propuesta 0004): descarga en JSON de todo lo que el
// negocio guarda de un contacto. Requiere sesión, capacidad `contacts:export` y
// que el contacto pertenezca al negocio de la sesión.
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const user = await getSessionUser();
  if (!user?.membership) {
    return NextResponse.json({ ok: false, error: "Sesión no válida." }, { status: 401 });
  }
  if (!hasCapability(user.role, "contacts:export")) {
    return NextResponse.json(
      { ok: false, error: "Tu rol no permite exportar datos personales." },
      { status: 403 },
    );
  }

  const { id } = await context.params;
  const result = await exportContactData({
    businessId: user.membership.businessId,
    contactId: id,
    actorName: user.name,
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 404 });
  }

  revalidatePath("/contactos");
  return new NextResponse(JSON.stringify(result.data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="contacto-${id}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
