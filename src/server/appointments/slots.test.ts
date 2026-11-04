import { describe, it, expect } from "vitest";
import { validateProposedSlot, toBusinessLocal } from "./slots";
import type { BusinessHour } from "@/generated/prisma/client";

const hours: BusinessHour[] = [
  { id: "h", businessId: "b", day: 1, openMinutes: 540, closeMinutes: 1020 },
];

describe("toBusinessLocal", () => {
  it("convierte un instante a día y minutos en la zona", () => {
    expect(toBusinessLocal(new Date("2026-11-02T10:30:00Z"), "UTC")).toEqual({ day: 1, minutes: 630 });
  });
});

describe("validateProposedSlot", () => {
  const now = new Date("2026-11-01T12:00:00Z");

  it("acepta un hueco válido", () => {
    const r = validateProposedSlot({
      timezone: "UTC",
      hours,
      existing: [],
      startAt: new Date("2026-11-02T10:00:00Z"),
      durationMinutes: 45,
      now,
    });
    expect(r.ok).toBe(true);
  });

  it("rechaza fuera del horario", () => {
    const r = validateProposedSlot({
      timezone: "UTC",
      hours,
      existing: [],
      startAt: new Date("2026-11-02T08:00:00Z"),
      durationMinutes: 45,
      now,
    });
    expect(r.ok).toBe(false);
  });

  it("rechaza un hueco en conflicto", () => {
    const r = validateProposedSlot({
      timezone: "UTC",
      hours,
      existing: [{ startAt: new Date("2026-11-02T10:30:00Z"), endAt: new Date("2026-11-02T11:30:00Z") }],
      startAt: new Date("2026-11-02T11:00:00Z"),
      durationMinutes: 45,
      now,
    });
    expect(r.ok).toBe(false);
  });
});
