// Ventana de servicio de 24 h de Meta (criterio 5): tras el último mensaje
// entrante se puede enviar libre durante 24 h; después solo plantillas aprobadas.
// Solo el mensaje entrante refresca la ventana (decisión de diseño #3).
export const MESSAGING_WINDOW_HOURS = 24;

export type MessagingWindow = {
  open: boolean;
  closedForMs: number;
};

export function messagingWindowStatus(
  lastInboundAt: Date | null,
  now = new Date(),
): MessagingWindow {
  if (!lastInboundAt) {
    return { open: false, closedForMs: Number.POSITIVE_INFINITY };
  }
  const elapsed = now.getTime() - lastInboundAt.getTime();
  const windowMs = MESSAGING_WINDOW_HOURS * 3600 * 1000;
  if (elapsed <= windowMs) return { open: true, closedForMs: 0 };
  return { open: false, closedForMs: elapsed - windowMs };
}
