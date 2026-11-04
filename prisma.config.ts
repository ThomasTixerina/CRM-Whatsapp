import { defineConfig } from "prisma/config";

// Prisma 7 carga las URLs de conexión desde aquí (fuera del schema). Se lee
// process.env (y no env()) para que `prisma generate` funcione sin base de datos.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? "",
    ...(process.env.SHADOW_DATABASE_URL
      ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL }
      : {}),
  },
});
