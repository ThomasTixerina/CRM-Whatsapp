import { NextResponse } from "next/server";
import { getSessionUser } from "@/server/auth";
import { hasCapability } from "@/lib/permissions";
import { resetTestConversation } from "@/server/probar";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const user = await getSessionUser();
  const membership = user?.membership;
  if (!user || !membership) {
    return NextResponse.json({ ok: false, error: "Sesión no válida." }, { status: 401 });
  }
  if (!hasCapability(user.role, "inbox:reply")) {
    return NextResponse.json({ ok: false, error: "Tu rol no permite probar el asistente." }, { status: 403 });
  }

  const conversation = await resetTestConversation({
    businessId: membership.businessId,
    userId: user.id,
  });
  return NextResponse.json({ ok: true, conversationId: conversation.id });
}
