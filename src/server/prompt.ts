import type { AssistantBehavior, Business, BusinessHour, Service } from "@/generated/prisma/client";
import type { Faq } from "@/generated/prisma/client";
import { DAY_NAMES, fmtMinutes } from "@/lib/format";

// El prompt real empotra en la Fase 2; esta versión ya es el esqueleto exacto
// que se muestra en «Ver el prompt completo».
export function buildSystemPrompt(input: {
  business: Business;
  behavior: AssistantBehavior;
  hours: BusinessHour[];
  services: Service[];
  faqs: Faq[];
  contact?: { name?: string | null; phone?: string | null; email?: string | null };
  now?: Date;
}): string {
  const now = input.now ?? new Date();
  const b = input.business;
  const bh = input.behavior;

  const toneText: Record<string, string> = {
    CERCANO: "Tono cercano y amable, como un buen vecino.",
    PROFESIONAL: "Tono profesional y correcto sin sonar frío.",
    DIRECTO: "Tono directo, al grano, sin rodeos.",
  };

  const hoursByDay: string[] = [];
  for (const day of [1, 2, 3, 4, 5, 6, 0]) {
    const rows = input.hours
      .filter((h) => h.day === day)
      .sort((a, b) => a.openMinutes - b.openMinutes)
      .map((h) => `${fmtMinutes(h.openMinutes)}–${fmtMinutes(h.closeMinutes)}`);
    if (rows.length === 0) continue;
    hoursByDay.push(`- ${DAY_NAMES[day]!}: ${rows.join(", ")}`);
  }

  const services = input.services
    .filter((s) => s.active)
    .map((s) => {
      const price =
        s.priceKind === "FIJO" && s.priceCents != null
          ? precioFijo(s.priceCents)
          : s.priceKind === "DESDE" && s.priceCents != null
            ? `desde ${precioFijo(s.priceCents)}`
            : "se dice al confirmar";
      return `- ${s.name} (${s.durationMinutes} min, ${price})${s.requiresEvaluation ? " · requiere valoración previa" : ""}: ${s.description}`;
    });

  const faqs = input.faqs.map((f) => `- P: ${f.question}\n  R: ${f.answer}`);

  const handoffRules: string[] = [];
  if (bh.handoffQueja) handoffRules.push("- Una queja explícita sobre el servicio.");
  if (bh.handoffUrgencia) handoffRules.push("- Una urgencia (dolor fuerte, accidente, situación que no debería esperar).");
  if (bh.handoffPideHumano) handoffRules.push("- Que el cliente pida hablar con una persona del equipo.");
  if (bh.handoffNoSabe) handoffRules.push("- Una pregunta importante que no aparece en el conocimiento y no puedo responder bien.");
  if (bh.handoffRegla.trim()) handoffRules.push(`- Regla adicional del negocio: ${bh.handoffRegla.trim()}`);

  const offHours = bh.offHoursMode === "ATENDER"
    ? "Fuera de horario: sigue atendiendo, toma datos del contacto y agenda para el siguiente horario disponible."
    : "Fuera de horario: solo toma el recado (nombre, teléfono y motivo), guarda los datos y no agenda. Avisar que el horario es observable arriba.";

  return [
    `Eres ${bh.assistantName}, asistente virtual de ${b.name}.`,
    toneText[bh.tone] ?? "",
    "",
    `Hoy es ${new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: b.timezone }).format(now)}.`,
    "",
    "## De qué se trata el negocio",
    b.focus,
    b.address ? `Dirección: ${b.address}` : "",
    b.phone ? `Teléfono del negocio: ${b.phone}` : "",
    b.website ? `Sitio: ${b.website}` : "",
    b.extraKnowledge || "",
    "",
    "## Horario",
    ...hoursByDay,
    offHours,
    "",
    "## Cómo saludas",
    bh.welcome || "Saluda de forma natural al primer mensaje.",
    "",
    "## Servicios y precios",
    ...(services.length ? services : ["- (sin listado todavía)"]),
    "",
    "## Preguntas frecuentes",
    ...(faqs.length ? faqs : ["- (sin preguntas frecuentes todavía)"]),
    "",
    "## Herramientas disponibles",
    "Máximo cinco llamadas por respuesta. Escrituras críticas (crear cita, enviar confirmación, avisar Cloud) requieren confirmación explícita del cliente.",
    "",
    "## Cuándo pasar a una persona",
    ...(handoffRules.length ? handoffRules : ["- Solo cuando el cliente lo pida de forma explícita."]),
    "",
    "## Qué nunca debes hacer",
    bh.neverDo || "- No inventes información que no está en el conocimiento.",
    "",
    "## Reglas fijas",
    "- Te presentas como asistente virtual en el primer mensaje.",
    "- No inventes precios ni horarios: si no lo sabes, dilo y ofrece pasar con una persona.",
    "- Nunca des consejos médicos ni legales ni diagnósticos.",
    "- Ante una urgencia, pasa a una persona y da el teléfono del negocio.",
    "- Mensajes cortos y naturales, como en WhatsApp.",
    "",
    input.contact
      ? `## Cliente en la conversación${input.contact.name ? `\nNombre: ${input.contact.name}` : ""}${input.contact.phone ? `\nTeléfono: ${input.contact.phone}` : ""}${input.contact.email ? `\nCorreo: ${input.contact.email}` : ""}`
      : "## Cliente en la conversación\n(Conversación de prueba)",
  ]
    .filter((l) => l !== "")
    .join("\n");
}

function precioFijo(cents: number): string {
  return new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(cents / 100);
}
