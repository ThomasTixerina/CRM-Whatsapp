import { getWorkerStatus } from "@/server/health/status";

// `/api/health` (criterio 20): expone el estado del worker y su último
// heartbeat. Un monitor externo puede consultarla; si `worker.alive` es falso,
// dispara el webhook de alerta configurado.
export async function GET(): Promise<Response> {
  const worker = await getWorkerStatus();
  return Response.json({ ok: true, worker });
}
