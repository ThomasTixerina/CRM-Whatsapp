import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Avatar del asistente; público: lo ve la burbuja y el widget del chat web. */
export async function GET() {
  const behavior = await prisma.assistantBehavior.findFirst({ include: { avatarAsset: true } });
  const asset = behavior?.avatarAsset;
  if (!asset) return new NextResponse(null, { status: 404 });
  const body = Buffer.from(asset.bytes);
  return new NextResponse(new Uint8Array(body), {
    headers: { "Content-Type": asset.mime, "Cache-Control": "public, max-age=60" },
  });
}
