// Worker de Atiende: líder por advisory lock, consume la cola `AgentJob` y
// mantiene un heartbeat para `/api/health`. Solo el proceso líder procesa; un
// segundo worker queda en espera y toma el relevo si el primero cae (ADR-0002).
import { log } from "@/lib/log";
import { prisma } from "@/lib/prisma-client";
import { isEncryptionKeySet } from "@/lib/crypto";
import { acquireLeadership } from "@/server/agent/leader";
import { claimJobs, executeJob, markJobFailed } from "@/server/agent/runner";
import { claimDueTasks, executeTask, markTaskFailed } from "@/server/schedule/runner";
import {
  claimDueDeliveries,
  executeDelivery,
  markDeliveryFailed,
} from "@/server/integrations/delivery";
import { purgeIntegrationHistory } from "@/server/integrations/events";
import { notifyHealthWebhook } from "@/server/health/notify";
import { activeProviderId } from "@/server/channels/provider";
import { startBaileysConnector, stopBaileysConnector } from "@/server/channels/baileys-connector";

const WORKER_ID = process.env.WORKER_ID ?? `worker-${process.pid}-${Date.now()}`;
const POLL_MS = 500;
const HEARTBEAT_MS = 5_000;
const INTEGRATION_PURGE_MS = 24 * 60 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL no configurada: el worker no puede arrancar.");
  }

  const leadership = await acquireLeadership(connectionString);
  log.info({ workerId: WORKER_ID }, "worker líder activo");

  // Fail-fast de cifrado: si hay una integración que guarda secretos pero falta
  // ENCRYPTION_KEY, no tiene sentido arrancar a medias.
  const googleAccount = await prisma.oauthAccount.findFirst();
  if (googleAccount && !isEncryptionKeySet()) {
    throw new Error(
      "Cuenta de Google conectada pero ENCRYPTION_KEY no está configurada. Define 32 bytes en base64 antes de arrancar.",
    );
  }

  // La sesión de Baileys se guarda cifrada (ADR-0005): sin clave no hay canal.
  const baileysEnabled = activeProviderId() === "baileys";
  if (baileysEnabled && !isEncryptionKeySet()) {
    throw new Error(
      "WHATSAPP_BAILEYS_ENABLED=true requiere ENCRYPTION_KEY: la sesión del canal se guarda cifrada.",
    );
  }
  if (baileysEnabled) {
    void startBaileysConnector().catch((error) =>
      log.error(
        { error: error instanceof Error ? error.message : String(error) },
        "baileys: el conector no arrancó",
      ),
    );
  }

  const heartbeat = setInterval(() => {
    prisma.workerHeartbeat
      .upsert({
        where: { id: "main" },
        create: { id: "main", workerId: WORKER_ID, startedAt: new Date(), lastBeatAt: new Date() },
        update: { workerId: WORKER_ID, lastBeatAt: new Date() },
      })
      .catch((error) => log.error({ error: error?.message }, "heartbeat falló"));
  }, HEARTBEAT_MS);

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(heartbeat);
    await stopBaileysConnector().catch(() => undefined);
    await notifyHealthWebhook({ type: "worker_stopped", message: `Worker ${WORKER_ID} se detuvo.` });
    await leadership.release();
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  // Purga diaria del historial de integraciones (retención de 30 días).
  let nextPurgeAt = Date.now();
  async function maybePurgeIntegrations(): Promise<void> {
    if (Date.now() < nextPurgeAt) return;
    nextPurgeAt = Date.now() + INTEGRATION_PURGE_MS;
    try {
      const purged = await purgeIntegrationHistory();
      if (purged > 0) log.info({ purged }, "historial de integraciones purgado");
    } catch (error) {
      log.error(
        { error: error instanceof Error ? error.message : String(error) },
        "purga de integraciones falló",
      );
    }
  }

  // Bucle de consumo: reclama turnos de IA, tareas programadas y entregas de
  // integraciones, los ejecuta y repite.
  while (!shuttingDown) {
    await maybePurgeIntegrations();

    let jobs;
    try {
      jobs = await claimJobs(WORKER_ID);
    } catch (error) {
      log.error({ error: error instanceof Error ? error.message : String(error) }, "reclamo de jobs falló");
      await sleep(POLL_MS);
      continue;
    }

    if (jobs.length > 0) {
      for (const job of jobs) {
        try {
          await executeJob(job);
        } catch (error) {
          await markJobFailed(job, error).catch((e) =>
            log.error({ error: e instanceof Error ? e.message : String(e) }, "marcar fallo falló"),
          );
        }
      }
    }

    let tasks: Awaited<ReturnType<typeof claimDueTasks>> = [];
    try {
      tasks = await claimDueTasks(WORKER_ID);
    } catch (error) {
      log.error({ error: error instanceof Error ? error.message : String(error) }, "reclamo de tareas falló");
      tasks = [];
    }

    for (const task of tasks) {
      try {
        await executeTask(task);
      } catch (error) {
        await markTaskFailed(task, error).catch((e) =>
          log.error({ error: e instanceof Error ? e.message : String(e) }, "marcar tarea fallida falló"),
        );
      }
    }

    let deliveries: Awaited<ReturnType<typeof claimDueDeliveries>> = [];
    try {
      deliveries = await claimDueDeliveries(WORKER_ID);
    } catch (error) {
      log.error(
        { error: error instanceof Error ? error.message : String(error) },
        "reclamo de entregas de integración falló",
      );
      deliveries = [];
    }

    for (const delivery of deliveries) {
      try {
        await executeDelivery(delivery);
      } catch (error) {
        await markDeliveryFailed(delivery, error).catch((e) =>
          log.error(
            { error: e instanceof Error ? e.message : String(e) },
            "marcar entrega fallida falló",
          ),
        );
      }
    }

    if (jobs.length === 0 && tasks.length === 0 && deliveries.length === 0) {
      await sleep(POLL_MS);
    }
  }
}

main().catch((error) => {
  log.error({ error: error instanceof Error ? error.message : String(error) }, "worker falló fatalmente");
  process.exit(1);
});
