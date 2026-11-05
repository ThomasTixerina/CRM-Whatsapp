import type { MembershipRole } from "@/generated/prisma/client";

// Matriz de capacidades (propuesta 0002, fase 1). Las server actions y los
// guards preguntan por capacidades, nunca por el rol crudo: así el día que
// exista multi-clínica o roles personalizados no hay que reescribir 25 sitios.
export const CAPABILITIES = [
  "summary:view",
  "activity:view",
  "inbox:view",
  "inbox:reply",
  "inbox:take",
  "appointments:view",
  "appointments:write",
  "contacts:view",
  "contacts:write",
  "contacts:export",
  "contacts:delete",
  "config:view",
  "config:write",
  "channels:write",
  "integrations:write",
  "users:manage",
  "business:delete",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

const VIEWER: Capability[] = [
  "summary:view",
  "activity:view",
  "inbox:view",
  "appointments:view",
  "contacts:view",
];

const AGENT: Capability[] = [
  ...VIEWER,
  "inbox:reply",
  "inbox:take",
  "appointments:write",
  "contacts:write",
];

const ADMIN: Capability[] = [
  ...AGENT,
  "contacts:export",
  "contacts:delete",
  "config:view",
  "config:write",
  "channels:write",
  "integrations:write",
  "users:manage",
];

const OWNER: Capability[] = [...ADMIN, "business:delete"];

export const ROLE_CAPABILITIES: Record<MembershipRole, readonly Capability[]> = {
  OWNER,
  ADMIN,
  AGENT,
  VIEWER,
};

export const ROLE_LABEL: Record<MembershipRole, string> = {
  OWNER: "Propietario",
  ADMIN: "Administrador",
  AGENT: "Agente",
  VIEWER: "Lector",
};

export const ROLE_DESCRIPTION: Record<MembershipRole, string> = {
  OWNER: "Todo, incluido borrar el negocio.",
  ADMIN: "Configura el asistente, el canal y los usuarios.",
  AGENT: "Bandeja, citas y contactos.",
  VIEWER: "Solo lectura.",
};

export function capabilitiesFor(role: MembershipRole | null | undefined): Capability[] {
  if (!role) return [];
  return [...ROLE_CAPABILITIES[role]];
}

export function hasCapability(role: MembershipRole | null | undefined, capability: Capability): boolean {
  if (!role) return false;
  return ROLE_CAPABILITIES[role].includes(capability);
}

/** Para decidir qué mostrar en el panel sin duplicar la matriz. */
export function canAny(role: MembershipRole | null | undefined, capabilities: Capability[]): boolean {
  return capabilities.some((capability) => hasCapability(role, capability));
}

export const ASSIGNABLE_ROLES: MembershipRole[] = ["ADMIN", "AGENT", "VIEWER"];
