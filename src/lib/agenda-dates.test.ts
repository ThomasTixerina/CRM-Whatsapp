import { describe, expect, it } from "vitest";
import {
  addDays,
  dateKeyInTimeZone,
  fmtAgendaTime,
  parseAgendaDate,
  parseAgendaFilter,
  toDatetimeLocalValue,
  todayKey,
  zonedLocalToUtc,
} from "./agenda-dates";

const CDMX = "America/Mexico_City";
const NY = "America/New_York";

describe("dateKeyInTimeZone", () => {
  it("usa la fecha local del negocio, no la fecha UTC", () => {
    // 02:00Z del día 6 todavía es el día 5 en Ciudad de México (UTC-6).
    expect(dateKeyInTimeZone(new Date("2026-11-06T02:00:00Z"), CDMX)).toBe("2026-11-05");
    expect(dateKeyInTimeZone(new Date("2026-11-06T07:00:00Z"), CDMX)).toBe("2026-11-06");
  });
});

describe("zonedLocalToUtc", () => {
  it("interpreta la hora local como hora de Ciudad de México", () => {
    expect(zonedLocalToUtc("2026-11-05T10:30", CDMX)?.toISOString()).toBe(
      "2026-11-05T16:30:00.000Z",
    );
  });

  it("resuelve el horario de verano de Nueva York", () => {
    expect(zonedLocalToUtc("2026-07-01T10:00", NY)?.toISOString()).toBe(
      "2026-07-01T14:00:00.000Z",
    );
    expect(zonedLocalToUtc("2026-12-01T10:00", NY)?.toISOString()).toBe(
      "2026-12-01T15:00:00.000Z",
    );
  });

  it("rechaza valores que no son datetime-local", () => {
    expect(zonedLocalToUtc("2026-11-05 10:30", CDMX)).toBeNull();
    expect(zonedLocalToUtc("", CDMX)).toBeNull();
    expect(zonedLocalToUtc("mañana", CDMX)).toBeNull();
  });
});

describe("toDatetimeLocalValue", () => {
  it("devuelve el valor que espera datetime-local en la zona del negocio", () => {
    expect(toDatetimeLocalValue(new Date("2026-11-05T16:30:00Z"), CDMX)).toBe(
      "2026-11-05T10:30",
    );
  });
});

describe("fmtAgendaTime", () => {
  it("muestra la hora en la zona del negocio", () => {
    expect(fmtAgendaTime(new Date("2026-11-05T16:30:00Z"), CDMX)).toContain("10:30");
  });
});

describe("addDays", () => {
  it("cruza fin de mes y de año", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });
});

describe("parseAgendaDate", () => {
  it("conserva una fecha válida", () => {
    expect(parseAgendaDate("2026-11-05", CDMX)).toBe("2026-11-05");
  });

  it("cae en hoy si la fecha no existe o el valor es raro", () => {
    expect(parseAgendaDate("2026-02-31", CDMX)).toBe(todayKey(CDMX));
    expect(parseAgendaDate("mañana", CDMX)).toBe(todayKey(CDMX));
    expect(parseAgendaDate(undefined, CDMX)).toBe(todayKey(CDMX));
  });
});

describe("parseAgendaFilter", () => {
  it("acepta solo los filtros conocidos", () => {
    expect(parseAgendaFilter("BOOKED")).toBe("BOOKED");
    expect(parseAgendaFilter("CANCELLED")).toBe("CANCELLED");
    expect(parseAgendaFilter("all")).toBe("all");
    expect(parseAgendaFilter("otro")).toBe("all");
    expect(parseAgendaFilter(undefined)).toBe("all");
  });
});
