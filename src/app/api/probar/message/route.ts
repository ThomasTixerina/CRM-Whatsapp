import { NextResponse } from "next/server";
import { getSessionUser } from "@/server/auth";
import { hasCapability } from "@/lib/permissions";
import { sendTestMessage } from "@/server/probar";

// Chat del simulador. Es una ruta HTTP normal (no un server action) para que el
// cliente añada los mensajes a su estado sin depender de un refresco RSC.
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const user = await getSessionUser();
  const membership = user?.membership;
  if (!user || !membership) {
    return NextResponse.json({ ok: false, error: "Sesión no válida." }, { status: 401 });
  }
  if (!hasCapability(user.role, "inbox:reply")) {
    return NextResponse.json({ ok: false, error: "Tu rol no permite probar el asistente." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Solicitud inválida." }, { status: 400 });
  }
  const text =
    typeof (body as { text?: unknown })?.text === "string"
      ? (body as { text: string }).text
      : "";

  try {
    const result = await sendTestMessage({
      businessId: membership.businessId,
      userId: user.id,
      text,
    });
    if (!result.ok) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: `El asistente no pudo responder: ${
          error instanceof Error ? error.message : String(error)
        }`,
      },
      { status: 500 },
    );
  }
}
