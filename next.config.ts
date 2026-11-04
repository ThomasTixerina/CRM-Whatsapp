import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client", "pg", "pino"],
  turbopack: {
    // Root explícito: evita que Turbopack tome C:\Users\user como raíz del proyecto.
    root: path.resolve(import.meta.dirname ?? "."),
  },
};

export default nextConfig;
