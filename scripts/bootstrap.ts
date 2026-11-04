// Crea el administrador inicial y, si SEED_DEMO=true, carga la Clínica Dental
// Lumen. Idempotente: corriendo una vez, ya no cambia nada existente.
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { hashPassword, temporaryPassword } from "../src/lib/password.js";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter });

async function main() {
  const email = process.env.ADMIN_EMAIL ?? "admin@atiende.local";
  const password = process.env.ADMIN_PASSWORD;
  const seedDemo = (process.env.SEED_DEMO ?? "false").toLowerCase() === "true";

  let admin = await prisma.user.findUnique({ where: { email } });
  if (admin) {
    console.log(`[bootstrap] administrador ya existe: ${email}`);
  } else if (password) {
    admin = await prisma.user.create({
      data: {
        email,
        name: "Administrador",
        passwordHash: hashPassword(password),
        mustChangePassword: false,
      },
    });
    console.log(`[bootstrap] administrador creado: ${email}`);
  } else {
    // Opción A con salvaguardas: admin por defecto con contraseña temporal
    // generada en el momento y cambio obligatorio en el primer login.
    const temp = temporaryPassword();
    admin = await prisma.user.create({
      data: {
        email,
        name: "Administrador",
        passwordHash: hashPassword(temp),
        mustChangePassword: true,
      },
    });
    console.log(`[bootstrap] ADMIN_PASSWORD no definida.`);
    console.log(`[bootstrap] administrador creado: ${email}`);
    console.log(`[bootstrap] contraseña temporal (una sola vez): ${temp}`);
    console.log(`[bootstrap] el admin deberá cambiarla en el primer login.`);
  }

  if (seedDemo && !(await prisma.business.findFirst())) {
    await seedLumen();
    console.log("[bootstrap] datos de demostración cargados: Clínica Dental Lumen");
  } else if (seedDemo) {
    console.log("[bootstrap] ya existe negocio; SEED_DEMO no repite datos");
  }

  // Una instalación siempre necesita un negocio: sin él no hay membresía y el
  // admin no podría entrar a configurarlo.
  let business = await prisma.business.findFirst({ orderBy: { createdAt: "asc" } });
  if (!business) {
    business = await prisma.business.create({
      data: { name: "Mi negocio", focus: "" },
    });
    console.log("[bootstrap] negocio inicial creado; edítalo en Ajustes → General");
  }

  // El administrador del seed es propietario del negocio más antiguo. Es un
  // upsert condicional: si ya tiene membresía no se le cambia el rol.
  const membership = await prisma.membership.findUnique({
    where: { userId_businessId: { userId: admin.id, businessId: business.id } },
  });
  if (!membership) {
    await prisma.membership.create({
      data: { userId: admin.id, businessId: business.id, role: "OWNER" },
    });
    console.log(`[bootstrap] ${email} es propietario de «${business.name}»`);
  }
}

async function seedLumen() {
  const business = await prisma.business.create({
    data: {
      name: "Clínica Dental Lumen",
      focus:
        "Clínica dental que ofrece consultas y tratamientos de odontología general y especializada, con atención por cita.",
      address: "Av. Insurgentes Sur 1425, Col. San José Insurgentes, Benito Juárez, CDMX",
      phone: "+52 55 5544 3322",
      website: "https://clinicadentallumen.mx",
      timezone: "America/Mexico_City",
      assistantOn: false,
      behavior: {
        create: {
          assistantName: "Lumen",
          tone: "CERCANO",
          welcome:
            "¡Hola! Soy Lumen, la asistente virtual de la Clínica Dental Lumen. ¿En qué te puedo ayudar hoy? Puedo darte información, agendar tu cita o conectar a una persona del equipo.",
          instructions: [
            "- Atiende con calidez y brevedad: mensajes amables de una o dos ideas.",
            "- Las citas se agendan solo con día, hora y servicio confirmados por el cliente.",
            "- No prometes precios finales: los servicios con valoración previa quedan como 'desde'.",
            "- Si preguntan por niñas o niños, indica que la clínica los atiende y que la primera visita solo toma unos minutos.",
            "- Si el cliente no sabe qué servicio necesita, orienta una primera visita.",
          ].join("\n"),
          neverDo:
            "- Nunca inventes precios ni horarios que no estén en tu conocimiento.\n" +
            "- Nunca des diagnósticos ni consejos médicos: eso corresponde al dentista.\n" +
            "- Nunca agendes en el calendario sin confirmación del cliente.\n" +
            "- Nunca compartas datos de otros pacientes.",
          offHoursMode: "SOLO_RECADO",
          handoffQueja: true,
          handoffUrgencia: true,
          handoffPideHumano: true,
          handoffNoSabe: true,
          handoffRegla:
            "Si el cliente menciona dolor desde hace más de dos días o pide hablar con la dentista, pásalo a una persona de inmediato.",
        },
      },
    },
    include: { behavior: true },
  });

  const hours: Array<[number, number, number]> = [];
  for (const day of [1, 2, 3, 4, 5]) {
    hours.push([day, 9 * 60, 14 * 60], [day, 16 * 60, 20 * 60]);
  }
  await prisma.businessHour.createMany({
    data: hours.map(([day, openMinutes, closeMinutes]) => ({
      businessId: business.id,
      day,
      openMinutes,
      closeMinutes,
    })),
  });

  const services = [
    ["Primera visita y revisión", "Consulta de valoración inicial con la dentista.", 30, "DESDE", 25000, false],
    ["Limpieza dental", "Limpieza profesional con pulido y revisión de encías.", 45, "DESDE", 45000, false],
    ["Empaste (plastía)", "Restauración de caries con resina del color del diente.", 45, "DESDE", 60000, false],
    ["Endodoncia", "Tratamiento de conducto con anestesia local.", 90, "DESDE", 180000, false],
    ["Blanqueamiento", "Sesión de blanqueamiento en consultorio.", 60, "FIJO", 250000, false],
    ["Ortodoncia invisible (alineadores)", "Plan personalizado de alineadores transparentes, con revisión cada 6 semanas.", 40, "DESDE", null, true],
    ["Implantes", "Cirugia de implante con corona final.", 60, "DESDE", null, true],
    ["Urgencias", "Atención inmediata para dolor, golpe o sangrado.", 30, "FIJO", 35000, false],
  ] as const;

  await prisma.service.createMany({
    data: services.map(([name, description, durationMinutes, priceKind, priceCents, requiresEvaluation]) => ({
      businessId: business.id,
      name,
      description,
      durationMinutes,
      priceKind,
      priceCents: priceCents ?? null,
      requiresEvaluation,
    })),
  });

  const faqs: Array<[string, string]> = [
    ["¿La primera consulta cuesta?", "La primera visita tiene un costo de $250 y dura unos 30 minutos; ahí la dentista te dice qué necesitas y cuánto puede costar tu tratamiento."],
    ["¿Manejan financiamiento?", "Manejamos pagos por tratamiento y aceptamos tarjetas. Para ortodoncia e implantes tenemos planes a 3 y 6 meses sin intereses."],
    ["¿Aceptan seguros?", "Sí, aceptamos los principales seguros extensivos y de gastos médicos, con facturación en el momento de tu cita."],
    ["¿Hay aparcamiento?", "Contamos con estacionamiento para clientes en el sótano del edificio, entrada por la plaza lateral."],
    ["¿Cómo se llega?", "Estamos a dos calles del metro Insurgentes Sur; el tren de la clínica es Av. Insurgentes Sur 1425, San José Insurgentes."],
    ["¿Atienden niños?", "Sí, atendemos a niñas y niños desde los 3 años. La primera visita es breve y solo de familiarización."],
    ["¿La primera visita es gratis?", "La primera visita tiene costo. La revisión con la dentista incluye diagnóstico y plan sin costo adicional."],
    ["¿Dónde puedo ver los precios?", "Los precios van 'desde' porque cada tratamiento se ajusta a tu caso; la dentista te da el costo exacto en tu primera visita."],
    ["¿Qué hago si tengo dolor?", "Escríbenos y te agendamos una urgencia el mismo día si hay espacio; de noche, solo si hay dolor fuerte o sangrado, te recomendamos un hospital cercano."],
    ["¿Puedo reprogramar mi cita?", "Sí, con al menos 24 horas de anticipación por el mismo chat; sin costo alguno."],
  ];

  await prisma.faq.createMany({
    data: faqs.map(([question, answer], i) => ({ businessId: business.id, question, answer, order: i })),
  });

  await prisma.business.update({
    where: { id: business.id },
    data: {
      extraKnowledge:
        "La Clínica Dental Lumen abre de lunes a viernes de 9:00 a 14:00 y de 16:00 a 20:00. " +
        "La dentista titular es la Dra. Abril Ramírez (CedProf 6894123). Aceptamos tarjetas, efectivo y transferencia. " +
        "Cuenta con estacionamiento en el sótano. Se atiende previa cita; las urgencias se acomodan en el transcurso del día.",
    },
  });
}

void main()
  .then(() => prisma.$disconnect())
  .catch((error) => {
    console.error("[bootstrap]", error);
    process.exit(1);
  });
