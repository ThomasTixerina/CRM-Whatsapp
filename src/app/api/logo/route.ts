import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const settings = await prisma.agencySettings.findUnique({
    where: { id: "main" },
    include: { logoAsset: true },
  });
  const asset = settings?.logoAsset;
  if (!asset) return new NextResponse(null, { status: 404 });
  const body = Buffer.from(asset.bytes);
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": asset.mime,
      "Cache-Control": "public, max-age=60",
    },
  });
}
