import { describe, expect, it } from "vitest";
import {
  ASSIGNABLE_ROLES,
  CAPABILITIES,
  capabilitiesFor,
  hasCapability,
  ROLE_CAPABILITIES,
  ROLE_LABEL,
  type Capability,
} from "./permissions";

// La matriz es el contrato de autorización de la fase 1. Si alguien cambia un
// rol, estas pruebas obligan a que el cambio sea deliberado.

const ALL = [...CAPABILITIES];

describe("matriz de capacidades", () => {
  it("cada rol declara solo capacidades conocidas", () => {
    for (const role of Object.keys(ROLE_CAPABILITIES) as Array<keyof typeof ROLE_CAPABILITIES>) {
      for (const capability of ROLE_CAPABILITIES[role]) {
        expect(ALL).toContain(capability);
      }
    }
  });

  it("los roles son acumulativos: VIEWER ⊆ AGENT ⊆ ADMIN ⊆ OWNER", () => {
    const viewer = new Set(ROLE_CAPABILITIES.VIEWER);
    const agent = new Set(ROLE_CAPABILITIES.AGENT);
    const admin = new Set(ROLE_CAPABILITIES.ADMIN);
    const owner = new Set(ROLE_CAPABILITIES.OWNER);

    for (const capability of viewer) expect(agent.has(capability)).toBe(true);
    for (const capability of agent) expect(admin.has(capability)).toBe(true);
    for (const capability of admin) expect(owner.has(capability)).toBe(true);
  });

  it("OWNER tiene todas las capacidades y ninguna repetida", () => {
    expect(new Set(ROLE_CAPABILITIES.OWNER)).toEqual(new Set(ALL));
    expect(ROLE_CAPABILITIES.OWNER.length).toBe(ALL.length);
  });

  it("VIEWER solo lee", () => {
    expect(hasCapability("VIEWER", "inbox:view")).toBe(true);
    expect(hasCapability("VIEWER", "inbox:reply")).toBe(false);
    expect(hasCapability("VIEWER", "appointments:write")).toBe(false);
    expect(hasCapability("VIEWER", "contacts:view")).toBe(true);
    expect(hasCapability("VIEWER", "contacts:write")).toBe(false);
    expect(hasCapability("VIEWER", "contacts:export")).toBe(false);
    expect(hasCapability("VIEWER", "contacts:delete")).toBe(false);
    expect(hasCapability("VIEWER", "config:view")).toBe(false);
  });

  it("AGENT opera pero no configura", () => {
    expect(hasCapability("AGENT", "inbox:reply")).toBe(true);
    expect(hasCapability("AGENT", "inbox:take")).toBe(true);
    expect(hasCapability("AGENT", "appointments:write")).toBe(true);
    expect(hasCapability("AGENT", "contacts:write")).toBe(true);
    expect(hasCapability("AGENT", "contacts:export")).toBe(false);
    expect(hasCapability("AGENT", "contacts:delete")).toBe(false);
    expect(hasCapability("AGENT", "config:write")).toBe(false);
    expect(hasCapability("AGENT", "users:manage")).toBe(false);
    expect(hasCapability("AGENT", "business:delete")).toBe(false);
  });

  it("ADMIN configura pero no borra el negocio", () => {
    expect(hasCapability("ADMIN", "config:write")).toBe(true);
    expect(hasCapability("ADMIN", "channels:write")).toBe(true);
    expect(hasCapability("ADMIN", "integrations:write")).toBe(true);
    expect(hasCapability("ADMIN", "contacts:export")).toBe(true);
    expect(hasCapability("ADMIN", "contacts:delete")).toBe(true);
    expect(hasCapability("ADMIN", "users:manage")).toBe(true);
    expect(hasCapability("ADMIN", "business:delete")).toBe(false);
  });

  it("solo OWNER puede borrar el negocio", () => {
    expect(hasCapability("OWNER", "business:delete")).toBe(true);
  });

  it("una sesión sin membresía no tiene ninguna capacidad", () => {
    for (const capability of ALL) {
      expect(hasCapability(null, capability)).toBe(false);
      expect(hasCapability(undefined, capability)).toBe(false);
    }
    expect(capabilitiesFor(null)).toEqual([]);
  });

  it("capabilitiesFor devuelve una copia, no la matriz viva", () => {
    const granted = capabilitiesFor("ADMIN");
    granted.push("business:delete" as Capability);
    expect(hasCapability("ADMIN", "business:delete")).toBe(false);
  });

  it("OWNER no se puede asignar desde la interfaz", () => {
    expect(ASSIGNABLE_ROLES).not.toContain("OWNER");
    expect(ASSIGNABLE_ROLES).toEqual(["ADMIN", "AGENT", "VIEWER"]);
  });

  it("cada rol tiene etiqueta legible", () => {
    for (const role of Object.keys(ROLE_LABEL)) {
      expect(ROLE_LABEL[role as keyof typeof ROLE_LABEL].length).toBeGreaterThan(0);
    }
  });
});
