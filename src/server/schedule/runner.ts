import { prisma } from "@/lib/prisma-client";
import { log } from "@/lib/log";
import { deliverReminder } from "@/server/channels/outbound";
import type { SchedulerTask } from "@/generated/prisma/client";

// Ventana de recuperación (criterio 13): una tarea atrasada más de 6 h se omite
// con motivo, porque enviar un recordatorio tan tarde no sirve.
export const RECOVERY_WINDOW_MS = 6 * 3600 * 1000;

const BATCH_SIZE = 10;

export async function claimDueTasks(workerId: string): Promise<SchedulerTask[]> {
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "SchedulerTask"
    SET "status" = 'PROCESSING',
        "lockedBy" = ${workerId},
        "lockedAt" = now(),
        "attempts" = "attempts" + 1
    WHERE "id" IN (
      SELECT "id"
      FROM "SchedulerTask"
      WHERE "status" = 'PENDING' AND "runAt" <= now()
      ORDER BY "runAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${BATCH_SIZE}
    )
    RETURNING "id"
  `;
  if (claimed.length === 0) return [];
  const ids = claimed.map((c) => c.id);
  return prisma.schedulerTask.findMany({ where: { id: { in: ids } } });
}

// Ejecuta una tarea. Los recordatorios se convierten en un mensaje + job
// OUTBOUND (con plantilla si la ventana está cerrada). Si venció hace más de
// 6 h, se marca SKIPPED con motivo (criterio 13).
export async function executeTask(task: SchedulerTask): Promise<void> {
  const overdueMs = Date.now() - task.runAt.getTime();
  if (overdueMs > RECOVERY_WINDOW_MS) {
    await prisma.schedulerTask.update({
      where: { id: task.id },
      data: {
        status: "SKIPPED",
        skippedReason: "Vencido más de 6 horas; se omitió el recordatorio.",
        doneAt: new Date(),
        lockedBy: null,
        lockedAt: null,
      },
    });
    log.warn({ taskId: task.id, overdueMs }, "tarea vencida > 6h; omitida");
    return;
  }

  if (task.kind === "SEND_REMINDER") {
    const result = await deliverReminder({
      id: task.id,
      businessId: task.businessId,
      conversationId: task.conversationId,
      appointmentId: task.appointmentId,
    });
    if (!result.ok) {
      await prisma.schedulerTask.update({
        where: { id: task.id },
        data: {
          status: "SKIPPED",
          skippedReason: result.skippedReason,
          doneAt: new Date(),
          lockedBy: null,
          lockedAt: null,
        },
      });
      log.warn({ taskId: task.id, reason: result.skippedReason }, "recordatorio omitido");
      return;
    }
  }

  await prisma.schedulerTask.update({
    where: { id: task.id },
    data: { status: "DONE", doneAt: new Date(), lockedBy: null, lockedAt: null },
  });
  log.info({ taskId: task.id, kind: task.kind }, "tarea programada completada");
}

export async function markTaskFailed(task: SchedulerTask, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  await prisma.schedulerTask.update({
    where: { id: task.id },
    data: { status: "FAILED", lastError: message, doneAt: new Date(), lockedBy: null, lockedAt: null },
  });
  log.error({ taskId: task.id, error: message }, "tarea programada falló");
}
