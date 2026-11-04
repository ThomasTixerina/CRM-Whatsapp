// Arranca la base de datos, aplica migraciones, crea el administrador y los
// datos de demostración, y levanta web + worker con un solo comando.
//
// - Si DATABASE_URL ya viene en el entorno (Postgres propio o producción), se
//   usa tal cual y no se arranca el servidor local de @prisma/dev.
// - La primera vez (sin migraciones) corre `prisma migrate dev --name init`;
//   después solo `prisma migrate deploy`.
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import process from "node:process";
import { getPrismaDevServerConnection, startPrismaDevServer } from "@prisma/dev";

const SERVER_NAME = "atiende";
const isWin = process.platform === "win32";
const npx = isWin ? "npx.cmd" : "npx";

// ---------------------------------------------------------------------------
// .env simple: pares KEY=VALUE (Next también lo lee; aquí lo cargamos para el
// worker y el bootstrap, que no lo hacen solos).
// ---------------------------------------------------------------------------
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    // Next quita las comillas del .env; el worker y el bootstrap deben ver el
    // mismo valor o `WHATSAPP_BAILEYS_ENABLED="true"` nunca coincidiría.
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0];
      const end = value.indexOf(quote, 1);
      value = end > 0 ? value.slice(1, end) : value.slice(1);
    } else {
      const comment = value.indexOf(" #");
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    if (!(key in process.env)) process.env[key] = value;
  }
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    // shell: true es requerido en Windows para resolver `npx.cmd` (sin él, Node
    // moderno lanza EINVAL). Los argumentos son fijos y sin espacios.
    const child = spawn(command, args, { env, stdio: "inherit", shell: true });
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} salió con código ${code}`)),
    );
  });
}

function forward(child) {
  child.stdout?.pipe(process.stdout, { end: false });
  child.stderr?.pipe(process.stderr, { end: false });
}

const children = new Set();
function spawnChild(command, args, env) {
  const child = spawn(command, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
  });
  children.add(child);
  forward(child);
  child.on("exit", (code) => {
    children.delete(child);
    console.log(`[dev] ${command} terminó con código ${code}`);
  });
  return child;
}

let dbServer = null;
async function shutdown() {
  console.log("[dev] cerrando…");
  for (const child of children) child.kill("SIGINT");
  children.clear();
  try {
    await dbServer?.close();
  } catch {
    // el servidor puede haberse ido ya
  }
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// El servidor de base puede estar vivo por un arranque anterior (p. ej. si
// este script murió sin cerrarlo): en ese caso nos conectamos a él.
async function acquireDatabase() {
  try {
    const server = await startPrismaDevServer({
      name: SERVER_NAME,
      persistenceMode: "stateful",
    });
    return {
      server,
      databaseUrl: server.database.prismaORMConnectionString,
      shadowUrl: server.shadowDatabase?.prismaORMConnectionString ?? server.shadowDatabase?.connectionString,
    };
  } catch (error) {
    const conn = await getPrismaDevServerConnection({ name: SERVER_NAME }).catch(() => null);
    if (!conn?.databaseUrl) throw error;
    console.log(`[dev] ya había un servidor de base «${SERVER_NAME}» vivo; nos conectamos a él`);
    return { server: null, databaseUrl: conn.databaseUrl, shadowUrl: conn.shadowDatabaseUrl };
  }
}

try {
  let databaseUrl = process.env.DATABASE_URL;
  let shadowUrl = process.env.SHADOW_DATABASE_URL;

  if (!databaseUrl) {
    console.log(`[dev] arrancando PostgreSQL local de Prisma («${SERVER_NAME}»)…`);
    const acquired = await acquireDatabase();
    dbServer = acquired.server;
    databaseUrl = acquired.databaseUrl;
    shadowUrl = acquired.shadowUrl;
  } else {
    console.log("[dev] usando DATABASE_URL del entorno");
  }

  const env = {
    ...process.env,
    DATABASE_URL: databaseUrl,
    ...(shadowUrl ? { SHADOW_DATABASE_URL: shadowUrl } : {}),
  };

  console.log("[dev] cliente de Prisma…");
  await run(npx, ["prisma", "generate"], env);

  const needsInit = !existsSync("prisma/migrations/migration_lock.toml");
  if (needsInit) {
    console.log("[dev] primera migración…");
    await run(npx, ["prisma", "migrate", "dev", "--name", "init"], env);
  } else {
    console.log("[dev] migraciones…");
    await run(npx, ["prisma", "migrate", "deploy"], env);
  }

  console.log("[dev] administrador y datos de demostración…");
  await run(npx, ["tsx", "scripts/bootstrap.ts"], env);

  console.log("[dev] web en http://localhost:3000 y worker iniciando (Ctrl-C para parar todo)…");
  spawnChild(npx, ["tsx", "src/worker/index.ts"], env);
  spawnChild(npx, ["next", "dev", "--turbopack"], env);
} catch (error) {
  console.error("[dev] error:", error?.message ?? error);
  await dbServer?.close().catch(() => {});
  process.exit(1);
}
