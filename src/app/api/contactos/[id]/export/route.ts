import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { hasCapability } from "@/lib/permissions";
import { getSessionUser } from "@/server/auth";
import { exportContactData } from "@/server/contacts";
import { createWindowLimiter } from "@/server/safety/rate-limit";

export const dynamic = "force-dynamic";

// La exportación ARCO entrega datos personales completos: se limita por usuario
// para evitar descargas masivas si una sesión se ve comprometida. El limitador
// es en memoria (una réplica); al escalar se moverá a Redis/Postgres como el
// resto de límites de la app.
const EXPORT_LIMIT = createWindowLimiter({ windowMs: 60_000, max: 10 });
const NO_SNIFF = { "X-Content-Type-Options": "nosniff" } as const;

function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json({ ok: false, error: message }, { status, headers: NO_SNIFF });
}

// Acceso/portabilidad ARCO (propuesta 0004): descarga en JSON de todo lo que el
// negocio guarda de un contacto. Requiere sesión, capacidad `contacts:export` y
// que el contacto pertenezca al negocio de la sesión.
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const user = await getSessionUser();
  if (!user?.membership) {
    return jsonError("Sesión no válida.", 401);
  }
  if (!hasCapability(user.role, "contacts:export")) {
    return jsonError("Tu rol no permite exportar datos personales.", 403);
  }
  if (EXPORT_LIMIT.isLimited(user.id)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Demasiadas exportaciones seguidas. Espera un minuto e intenta de nuevo.",
      },
      { status: 429, headers: { ...NO_SNIFF, "Retry-After": "60" } },
    );
  }

  const { id } = await context.params;
  const result = await exportContactData({
    businessId: user.membership.businessId,
    contactId: id,
    actorName: user.name,
  });
  if (!result.ok) {
    return jsonError(result.error, 404);
  }

  revalidatePath("/contactos");
  return new NextResponse(JSON.stringify(result.data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="contacto-${id}.json"`,
      "Cache-Control": "no-store",
      ...NO_SNIFF,
    },
  });
}
