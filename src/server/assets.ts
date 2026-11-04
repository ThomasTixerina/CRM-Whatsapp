import "server-only";
import { prisma } from "@/lib/db";

const MAX_SIZE = 512 * 1024;

export async function storeAsset(
  kind: "AGENCY_LOGO" | "ASSISTANT_AVATAR",
  file: File,
): Promise<{ ok: true; assetId: string } | { ok: false; error: string }> {
  if (!file || file.size === 0) return { ok: false, error: "No recibí ningún archivo." };
  if (!file.type.startsWith("image/")) return { ok: false, error: "El archivo debe ser una imagen." };
  if (file.size > MAX_SIZE) return { ok: false, error: "La imagen pesa demasiado (máximo 512 KB)." };
  const bytes = Buffer.from(await file.arrayBuffer());
  const asset = await prisma.asset.create({
    data: { kind, mime: file.type, bytes },
  });
  return { ok: true, assetId: asset.id };
}

export async function clearLogo(assetId: string): Promise<void> {
  await prisma.agencySettings.update({ where: { id: "main" }, data: { logoAssetId: null } });
  await prisma.asset.delete({ where: { id: assetId } });
}

export async function clearAvatar(behaviorId: string, assetId: string): Promise<void> {
  await prisma.assistantBehavior.update({ where: { id: behaviorId }, data: { avatarAssetId: null } });
  await prisma.asset.delete({ where: { id: assetId } });
}
