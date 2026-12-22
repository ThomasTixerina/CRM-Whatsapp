import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // Sin el globo de desarrollo ("N") sobre el panel: las capturas para README y
  // los videos quedan limpias.
  devIndicators: false,
  serverExternalPackages: ["@prisma/client", "pg", "pino"],
  turbopack: {
    // Root explícito: evita que Turbopack tome C:\Users\user como raíz del proyecto.
    root: path.resolve(import.meta.dirname ?? "."),
  },
};

export default nextConfig;
