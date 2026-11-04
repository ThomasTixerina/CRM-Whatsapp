import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BufferJSON, initAuthCreds, proto } from "baileys";
import type {
  AuthenticationCreds,
  AuthenticationState,
  SignalDataSet,
  SignalDataTypeMap,
} from "baileys";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { log } from "@/lib/log";

// SesiÃ³n de Baileys cifrada en disco (ADR-0005). Es el equivalente de
// `useMultiFileAuthState`, pero cada archivo se guarda con el sobre `v1:` de
// `crypto.ts`; una sesiÃ³n en claro se ignora y obliga a emparejar de nuevo.
//
// Las escrituras se serializan por archivo: Baileys guarda claves de seÃ±al en
// paralelo y dos escrituras simultÃ¡neas del mismo archivo lo corrompen.

class FileLock {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

const locks = new Map<string, FileLock>();

function lockFor(path: string): FileLock {
  const existing = locks.get(path);
  if (existing) return existing;
  const created = new FileLock();
  locks.set(path, created);
  return created;
}

// Baileys usa `/` y `:` en los identificadores de clave; no son vÃ¡lidos como
// nombre de archivo en todas las plataformas.
function fixFileName(file: string): string {
  return file.replace(/\//g, "__").replace(/:/g, "-");
}

function isEncrypted(raw: string): boolean {
  return raw.startsWith("v1:") || raw.startsWith("1:");
}

export type EncryptedAuthState = {
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
};

export async function createEncryptedAuthState(folder: string): Promise<EncryptedAuthState> {
  const writeData = (file: string, data: unknown): Promise<void> => {
    const path = join(folder, fixFileName(file));
    return lockFor(path).run(async () => {
      await mkdir(folder, { recursive: true });
      await writeFile(path, encryptSecret(JSON.stringify(data, BufferJSON.replacer)), "utf8");
    });
  };

  const readData = (file: string): Promise<unknown> => {
    const path = join(folder, fixFileName(file));
    return lockFor(path).run(async () => {
      let raw: string;
      try {
        raw = await readFile(path, "utf8");
      } catch {
        return null; // todavÃ­a no existe
      }
      if (!isEncrypted(raw)) {
        log.warn({ file: path }, "sesiÃ³n de Baileys sin cifrar; se ignora y hay que emparejar de nuevo");
        return null;
      }
      try {
        return JSON.parse(decryptSecret(raw), BufferJSON.reviver);
      } catch (error) {
        log.warn(
          { file: path, error: error instanceof Error ? error.message : String(error) },
          "no se pudo descifrar la sesiÃ³n de Baileys (Â¿cambiÃ³ ENCRYPTION_KEY?)",
        );
        return null;
      }
    });
  };

  const removeData = (file: string): Promise<void> => {
    const path = join(folder, fixFileName(file));
    return lockFor(path).run(async () => {
      await unlink(path).catch(() => undefined);
    });
  };

  const keys: AuthenticationState["keys"] = {
    get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
      const data: Record<string, SignalDataTypeMap[T] | null> = {};
      await Promise.all(
        ids.map(async (id) => {
          let value = (await readData(`${type}-${id}.json`)) as SignalDataTypeMap[T] | null;
          if (type === "app-state-sync-key" && value) {
            value = proto.Message.AppStateSyncKeyData.fromObject(value) as unknown as SignalDataTypeMap[T];
          }
          data[id] = value;
        }),
      );
      // Baileys tipa la ausencia de clave como valor, no como null.
      return data as { [id: string]: SignalDataTypeMap[T] };
    },
    set: async (data: SignalDataSet) => {
      const tasks: Promise<void>[] = [];
      const categories = data as Record<string, Record<string, unknown> | undefined>;
      for (const [category, entries] of Object.entries(categories)) {
        if (!entries) continue;
        for (const [id, value] of Object.entries(entries)) {
          const file = `${category}-${id}.json`;
          tasks.push(value ? writeData(file, value) : removeData(file));
        }
      }
      await Promise.all(tasks);
    },
  };

  const creds =
    ((await readData("creds.json")) as AuthenticationCreds | null) ?? initAuthCreds();

  return {
    state: { creds, keys },
    saveCreds: () => writeData("creds.json", creds),
  };
}
