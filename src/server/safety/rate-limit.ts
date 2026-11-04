// Limitador de ventana fija en memoria. Se usa en el widget (por IP y por
// sesión) y en login. No se comparte entre réplicas: se migrará a Redis o
// Postgres cuando el despliegue escale (documentado en la propuesta).
export type WindowLimiter = {
  isLimited: (key: string) => boolean;
  size: () => number;
};

export function createWindowLimiter(input: {
  windowMs: number;
  max: number;
  maxKeys?: number;
  now?: () => number;
}): WindowLimiter {
  const hits = new Map<string, { count: number; first: number }>();
  const now = input.now ?? Date.now;
  const maxKeys = input.maxKeys ?? 10_000;

  function prune(at: number): void {
    if (hits.size < maxKeys) return;
    for (const [key, bucket] of hits) {
      if (at - bucket.first > input.windowMs) hits.delete(key);
    }
    // Si sigue lleno (todo dentro de la ventana), se descarta el más antiguo
    // para que el mapa nunca crezca sin límite.
    if (hits.size >= maxKeys) {
      const oldest = hits.keys().next().value;
      if (oldest !== undefined) hits.delete(oldest);
    }
  }

  return {
    isLimited(key: string): boolean {
      const at = now();
      prune(at);

      const bucket = hits.get(key);
      if (!bucket || at - bucket.first > input.windowMs) {
        hits.set(key, { count: 1, first: at });
        return false;
      }
      bucket.count += 1;
      return bucket.count > input.max;
    },
    size(): number {
      return hits.size;
    },
  };
}
