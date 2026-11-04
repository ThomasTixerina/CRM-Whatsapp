import { describe, it, expect } from "vitest";
import { messagingWindowStatus } from "./window";

describe("messagingWindowStatus", () => {
  it("abierta dentro de 24 h", () => {
    const last = new Date(Date.now() - 3600 * 1000);
    expect(messagingWindowStatus(last).open).toBe(true);
  });

  it("cerrada tras 24 h", () => {
    const last = new Date(Date.now() - 25 * 3600 * 1000);
    expect(messagingWindowStatus(last).open).toBe(false);
  });

  it("cerrada sin mensaje entrante", () => {
    expect(messagingWindowStatus(null).open).toBe(false);
  });
});
