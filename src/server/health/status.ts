import { prisma } from "@/lib/prisma-client";

// Estado del worker a partir de su heartbeat. El worker late cada 5 s; más de
// 15 s sin latido se considera caído.
const STALE_MS = 15_000;

export type WorkerStatus = {
  alive: boolean;
  workerId: string | null;
  startedAt: Date | null;
  lastBeatAt: Date | null;
};

export async function getWorkerStatus(): Promise<WorkerStatus> {
  const hb = await prisma.workerHeartbeat.findUnique({ where: { id: "main" } });
  if (!hb) {
    return { alive: false, workerId: null, startedAt: null, lastBeatAt: null };
  }
  return {
    alive: Date.now() - hb.lastBeatAt.getTime() < STALE_MS,
    workerId: hb.workerId,
    startedAt: hb.startedAt,
    lastBeatAt: hb.lastBeatAt,
  };
}
