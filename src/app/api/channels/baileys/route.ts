import QRCode from "qrcode";
import { getSessionUser } from "@/server/auth";
import { hasCapability } from "@/lib/permissions";
import { readBaileysStatus } from "@/server/channels/baileys-status";

// Estado del canal de pruebas para el panel. El socket vive en el worker; aquí
// solo se lee el archivo de estado y, si hay QR vigente, se convierte en imagen.
// Solo el administrador puede vincular un dispositivo, así que solo él lo ve.

export const dynamic = "force-dynamic";

// El QR de WhatsApp caduca en menos de un minuto; si el worker se queda atrás,
// es mejor no mostrar uno viejo que fallaría al escanear.
const QR_TTL_MS = 60_000;

// El QR es efímero y de un solo uso: ni el navegador ni un proxy deben guardarlo.
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(): Promise<Response> {
  const user = await getSessionUser();
  if (!user) return new Response("unauthorized", { status: 401 });
  if (!hasCapability(user.role, "channels:write")) return new Response("forbidden", { status: 403 });

  const status = await readBaileysStatus();
  if (!status) {
    return Response.json(
      {
        state: "disconnected",
        detail: null,
        updatedAt: null,
        qrDataUrl: null,
      },
      { headers: NO_STORE },
    );
  }

  const qr = status.qr;
  const qrAt = status.qrAt;
  const qrFresh =
    status.state === "qr" && qr && qrAt
      ? Date.now() - new Date(qrAt).getTime() < QR_TTL_MS
      : false;

  const qrDataUrl =
    qrFresh && qr
      ? await QRCode.toDataURL(qr, {
          margin: 1,
          width: 320,
          errorCorrectionLevel: "M",
        }).catch(() => null)
      : null;

  return Response.json(
    {
      state: status.state,
      detail: status.detail ?? null,
      updatedAt: status.updatedAt,
      qrDataUrl,
    },
    { headers: NO_STORE },
  );
}
