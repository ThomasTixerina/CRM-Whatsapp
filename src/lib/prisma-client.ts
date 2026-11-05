import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

// Cliente Prisma sin `server-only`: lo usan los procesos que corren fuera del
// bundler de Next (el worker con `tsx`, scripts). `src/lib/db.ts` lo reexporta
// con la marca `server-only` para los Server Components.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function create(): PrismaClient {
  const connectionString = process.env.DATABASE_URL ?? "";
  // La base local de @prisma/dev cierra conexiones inactivas; si el pool las
  // reutiliza, Prisma lanza P1017 (ConnectionClosed). Un idleTimeout corto en
  // desarrollo hace que el pool las suelte antes de que el servidor las cierre.
  // En producción el pool puede conservarlas más tiempo.
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      max: 5,
      idleTimeoutMillis: process.env.NODE_ENV === "production" ? 30_000 : 1_000,
      connectionTimeoutMillis: 10_000,
      keepAlive: true,
    }),
  });
}

export const prisma: PrismaClient = globalForPrisma.prisma ?? create();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
