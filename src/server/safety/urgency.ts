// Detección determinista de urgencia (ADR-0001 "handoff híbrido"): antes de
// llamar al modelo, se comprueba si el mensaje del cliente contiene un término
// de urgencia configurado. Si coincide, se silencia al asistente (criterio 9).

export const DEFAULT_URGENCY_TERMS = [
  "emergencia",
  "urgencia",
  "sangr", // cubre sangre, sangrado, sangrando
  "accidente",
  "no respira",
  "dolor insoportable",
  "no aguanto",
  "desmayo",
  "fractura",
];

// Parsea los términos configurados (una línea por término). Si está vacío, usa
// los términos por defecto.
export function urgencyTerms(configured: string): string[] {
  const raw = (configured ?? "").trim() ? configured : DEFAULT_URGENCY_TERMS.join("\n");
  return raw
    .split(/\r?\n/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

// Devuelve true si el texto contiene alguno de los términos (insensible a
// mayúsculas). `enabled` permite que el negocio desactive el handoff por
// urgencia por completo.
export function detectUrgency(text: string, configured: string, enabled = true): boolean {
  if (!enabled) return false;
  const normalized = text.toLowerCase();
  return urgencyTerms(configured).some((term) => normalized.includes(term));
}
