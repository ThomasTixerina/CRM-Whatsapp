// Consumo de la cola: reclama jobs con FOR UPDATE SKIP LOCKED y los ejecuta.
// Corre en el proceso `worker` (tsx), así que importa el cliente sin
// `server-only`.
import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import { runTurn } from "@/server/agent/run-turn";
import { executeOutboundJob } from "@/server/channels/outbound";
import type { AgentJob } from "@/generated/prisma/client";

// Lote máximo por pasada; evita acaparar si entran muchas conversaciones a la vez.
const BATCH_SIZE = 10;

// Reclama un lote de jobs listos de forma atómica. `FOR UPDATE SKIP LOCKED`
// garantiza que dos workers nunca tomen el mismo job (criterio de aceptación 3).
export async function claimJobs(workerId: string): Promise<AgentJob[]> {
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "AgentJob"
    SET "status" = 'PROCESSING',
        "lockedBy" = ${workerId},
        "lockedAt" = now(),
        "attempts" = "attempts" + 1
    WHERE "id" IN (
      SELECT "id"
      FROM "AgentJob"
      WHERE "status" = 'PENDING' AND "availableAt" <= now()
      ORDER BY "availableAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${BATCH_SIZE}
    )
    RETURNING "id"
  `;
  if (claimed.length === 0) return [];
  const ids = claimed.map((c) => c.id);
  return prisma.agentJob.findMany({ where: { id: { in: ids } } });
}

// Ejecuta un job. Los turnos corren el motor real (prompt + herramientas); los
// OUTBOUND envían por WhatsApp con la ventana y las plantillas ya resueltas.
export async function executeJob(job: AgentJob): Promise<void> {
  if (job.kind === "TURN" && job.conversationId) {
    await runTurn({ businessId: job.businessId, conversationId: job.conversationId, turnId: job.id });
  } else if (job.kind === "OUTBOUND") {
    await executeOutboundJob({
      id: job.id,
      businessId: job.businessId,
      conversationId: job.conversationId,
      payload: job.payload,
    });
  } else {
    log.info({ jobId: job.id, kind: job.kind }, "kind sin ejecutor todavía");
  }
  await prisma.agentJob.update({
    where: { id: job.id },
    data: { status: "DONE", finishedAt: new Date(), lockedBy: null, lockedAt: null },
  });
}

// Marca un job como fallido: reintenta con backoff exponencial o, agotados los
// intentos, lo deja en FAILED con el último error.
export async function markJobFailed(job: AgentJob, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  if (job.attempts >= job.maxAttempts) {
    log.error({ jobId: job.id, attempt: job.attempts, error: message }, "turno agotó reintentos");
    await prisma.agentJob.update({
      where: { id: job.id },
      data: {
        status: "FAILED",
        lastError: message,
        finishedAt: new Date(),
        lockedBy: null,
        lockedAt: null,
      },
    });
    return;
  }
  const backoffMs = 2 ** (job.attempts - 1) * 1_000; // 1s, 2s, 4s…
  log.warn({ jobId: job.id, attempt: job.attempts, backoffMs, error: message }, "turno falló; se reintentará");
  await prisma.agentJob.update({
    where: { id: job.id },
    data: {
      status: "PENDING",
      lastError: message,
      availableAt: new Date(Date.now() + backoffMs),
      lockedBy: null,
      lockedAt: null,
    },
  });
}
