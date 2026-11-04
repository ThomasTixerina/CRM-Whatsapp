import { describe, it, expect } from "vitest";
import { encryptSecret, decryptSecret, isEncryptionKeySet, maskSecret } from "./crypto";

describe("crypto", () => {
  it("cifra en formato versionado v1 y descifra", () => {
    const enc = encryptSecret("hola secreto");
    expect(enc.startsWith("v1:")).toBe(true);
    expect(decryptSecret(enc)).toBe("hola secreto");
  });

  it("descifra el formato legacy 1: sin romper registros viejos", () => {
    const enc = encryptSecret("legacy");
    const legacy = `1:${enc.slice("v1:".length)}`;
    expect(decryptSecret(legacy)).toBe("legacy");
  });

  it("enmascara secretos", () => {
    expect(maskSecret("abcdef")).toBe("••••••cdef");
  });

  it("tiene la clave configurada (setup)", () => {
    expect(isEncryptionKeySet()).toBe(true);
  });
});
