// Arreglo puntual del nombre de un servicio de la demo Lumen cargada antes de
// la corrección del bootstrap. Idempotente: si no hay nada que corregir, no toca.
import { getPrismaDevServerConnection } from "@prisma/dev";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";

const conn = await getPrismaDevServerConnection({ name: "atiende" });
if (!conn?.databaseUrl) {
  console.log("[fix-lumen] no hay servidor de base «atiende» vivo; nada que hacer");
  process.exit(0);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: conn.databaseUrl }) });

const result = await prisma.service.updateMany({
  where: { name: { contains: "Ortondoncia invisible consecutivos" } },
  data: {
    name: "Ortodoncia invisible (alineadores)",
    description: "Plan personalizado de alineadores transparentes, con revisión cada 6 semanas.",
  },
});

console.log(`[fix-lumen] servicios corregidos: ${result.count}`);
await prisma.$disconnect();
