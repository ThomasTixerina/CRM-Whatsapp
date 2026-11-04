import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEncryptedAuthState } from "./baileys-auth";

let dir: string | null = null;

async function tempDir(): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), "atiende-baileys-"));
  return dir;
}

afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = null;
});

describe("sesiÃ³n cifrada de Baileys", () => {
  it("guarda las credenciales cifradas y las recupera", async () => {
    const folder = await tempDir();

    const first = await createEncryptedAuthState(folder);
    first.state.creds.registered = true;
    await first.saveCreds();

    const raw = await readFile(join(folder, "creds.json"), "utf8");
    expect(raw.startsWith("v1:")).toBe(true);
    expect(raw).not.toContain("registered");

    const second = await createEncryptedAuthState(folder);
    expect(second.state.creds.registered).toBe(true);
  });

  it("ignora una sesiÃ³n guardada sin cifrar", async () => {
    const folder = await tempDir();
    await writeFile(join(folder, "creds.json"), JSON.stringify({ registered: true }), "utf8");

    const state = await createEncryptedAuthState(folder);

    expect(state.state.creds.registered).not.toBe(true);
  });

  it("guarda y recupera claves de seÃ±al", async () => {
    const folder = await tempDir();
    const { state } = await createEncryptedAuthState(folder);

    await state.keys.set({ session: { "5511.0": Buffer.from([1, 2, 3]) } });
    const loaded = await state.keys.get("session", ["5511.0"]);

    expect(Buffer.from(loaded["5511.0"] as Uint8Array)).toEqual(Buffer.from([1, 2, 3]));
  });

  it("borra la clave cuando se guarda null", async () => {
    const folder = await tempDir();
    const { state } = await createEncryptedAuthState(folder);

    await state.keys.set({ "pre-key": { "7": { public: Buffer.from([1]), private: Buffer.from([2]) } } });
    await state.keys.set({ "pre-key": { "7": null } });

    const loaded = await state.keys.get("pre-key", ["7"]);
    expect(loaded["7"]).toBeNull();
  });
});
