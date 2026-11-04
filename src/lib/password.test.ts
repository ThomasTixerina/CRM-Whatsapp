import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword, temporaryPassword } from "./password";

describe("password", () => {
  it("verifica la contraseña correcta y rechaza la incorrecta", () => {
    const hash = hashPassword("password123");
    expect(verifyPassword("password123", hash)).toBe(true);
    expect(verifyPassword("wrong-password", hash)).toBe(false);
  });

  it("rechaza contraseñas cortas", () => {
    expect(() => hashPassword("corta")).toThrow();
  });

  it("genera una contraseña temporal", () => {
    expect(temporaryPassword().length).toBeGreaterThan(0);
  });
});
