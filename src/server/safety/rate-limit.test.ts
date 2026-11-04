import { describe, expect, it } from "vitest";
import { createWindowLimiter } from "./rate-limit";

describe("createWindowLimiter", () => {
  it("permite hasta el máximo y bloquea el siguiente", () => {
    const limiter = createWindowLimiter({ windowMs: 60_000, max: 2, now: () => 1_000 });
    expect(limiter.isLimited("ip")).toBe(false);
    expect(limiter.isLimited("ip")).toBe(false);
    expect(limiter.isLimited("ip")).toBe(true);
  });

  it("separa claves distintas", () => {
    const limiter = createWindowLimiter({ windowMs: 60_000, max: 1, now: () => 1_000 });
    expect(limiter.isLimited("a")).toBe(false);
    expect(limiter.isLimited("b")).toBe(false);
    expect(limiter.isLimited("a")).toBe(true);
  });

  it("reinicia al pasar la ventana", () => {
    let now = 1_000;
    const limiter = createWindowLimiter({ windowMs: 60_000, max: 1, now: () => now });
    expect(limiter.isLimited("ip")).toBe(false);
    expect(limiter.isLimited("ip")).toBe(true);
    now += 60_001;
    expect(limiter.isLimited("ip")).toBe(false);
  });

  it("acota el tamaño del mapa descartando claves viejas", () => {
    let now = 0;
    const limiter = createWindowLimiter({ windowMs: 1_000, max: 5, maxKeys: 2, now: () => now });
    limiter.isLimited("a");
    limiter.isLimited("b");
    now += 2_000;
    limiter.isLimited("c");
    expect(limiter.size()).toBeLessThanOrEqual(2);
  });
});
