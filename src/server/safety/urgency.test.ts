import { describe, it, expect } from "vitest";
import { detectUrgency } from "./urgency";

describe("detectUrgency", () => {
  it("detecta términos por defecto", () => {
    expect(detectUrgency("tengo una emergencia", "")).toBe(true);
    expect(detectUrgency("me está sangrando", "")).toBe(true);
    expect(detectUrgency("hola quiero una cita", "")).toBe(false);
  });

  it("respeta términos configurados", () => {
    expect(detectUrgency("me duele", "duele")).toBe(true);
    expect(detectUrgency("me duele", "")).toBe(false);
  });

  it("respeta el interruptor enabled", () => {
    expect(detectUrgency("emergencia", "", false)).toBe(false);
  });
});
