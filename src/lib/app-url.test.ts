import { afterEach, describe, expect, it } from "vitest";
import { appUrl } from "./app-url";

const original = process.env.APP_URL;

afterEach(() => {
  if (original === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = original;
});

describe("appUrl", () => {
  it("construye la URL sobre APP_URL y no sobre el Host de la petición", () => {
    process.env.APP_URL = "https://atiende.example.com";
    expect(appUrl("/login").toString()).toBe("https://atiende.example.com/login");
    expect(appUrl("/integraciones?ok=google").toString()).toBe(
      "https://atiende.example.com/integraciones?ok=google",
    );
  });

  it("cae a localhost en desarrollo si APP_URL no está definida", () => {
    delete process.env.APP_URL;
    expect(appUrl("/resumen").toString()).toBe("http://localhost:3000/resumen");
  });
});
