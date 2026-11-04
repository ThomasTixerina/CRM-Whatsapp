// Aviso externo de salud (ADR-0007): POST a un webhook opcional cuando el worker
// se detiene. Es best-effort: un fallo del webhook no debe tumbar al worker.
export async function notifyHealthWebhook(event: { type: string; message: string }): Promise<void> {
  const url = (process.env.HEALTH_WEBHOOK_URL ?? "").trim();
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...event, at: new Date().toISOString() }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // sin acción: el aviso es opcional y no bloquea el cierre
  }
}
