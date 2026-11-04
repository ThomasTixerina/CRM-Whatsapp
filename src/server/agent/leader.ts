// Liderazgo del worker mediante advisory lock de PostgreSQL (ADR-0002).
// El lock es de sesión: se adquiere sobre una conexión dedicada de `pg` y se
// libera al cerrarla. Si el worker líder muere, su conexión cae y el siguiente
// worker en espera toma el relevo automáticamente.
import { Client } from "pg";
import { log } from "@/lib/log";

// Clave numérica arbitraria y estable que identifica el lock de Atiende.
const LEADER_LOCK_ID = 72_700_1;

export type Leadership = {
  release: () => Promise<void>;
};

export async function acquireLeadership(connectionString: string): Promise<Leadership> {
  const client = new Client({ connectionString });
  await client.connect();
  // Bloquea hasta ser líder: un solo worker lo sostiene a la vez; los demás
  // esperan aquí y heredan el liderazgo cuando el actual lo suelta o muere.
  await client.query("SELECT pg_advisory_lock($1)", [LEADER_LOCK_ID]);
  log.info({ lockId: LEADER_LOCK_ID }, "worker es líder (advisory lock adquirido)");

  let released = false;
  return {
    release: async () => {
      if (released) return;
      released = true;
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [LEADER_LOCK_ID]);
      } catch {
        // la conexión pudo haberse caído; el lock se libera igual al cerrarla.
      }
      await client.end().catch(() => {});
      log.info("liderazgo liberado");
    },
  };
}
