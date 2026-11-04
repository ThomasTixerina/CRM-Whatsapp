import { describe, it, expect } from "vitest";
import { isDomainAllowed } from "./allowlist";

describe("isDomainAllowed", () => {
  it("permite dominio exacto", () => {
    expect(isDomainAllowed("https://clinicadentallumen.mx", "clinicadentallumen.mx")).toBe(true);
  });

  it("permite subdominio", () => {
    expect(isDomainAllowed("https://app.clinicadentallumen.mx", "clinicadentallumen.mx")).toBe(true);
  });

  it("rechaza dominio no listado", () => {
    expect(isDomainAllowed("https://evil.com", "clinicadentallumen.mx")).toBe(false);
  });

  it("rechaza sin origin cuando hay allowlist", () => {
    expect(isDomainAllowed(null, "clinicadentallumen.mx")).toBe(false);
  });

  it("permite todo sin allowlist", () => {
    expect(isDomainAllowed("https://anything.com", "")).toBe(true);
  });
});
