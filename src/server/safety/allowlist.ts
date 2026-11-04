// Allowlist de dominios para el widget de chat web (criterio 12). Sin dominios
// configurados, el widget queda abierto (desarrollo); con dominios, solo se
// aceptan peticiones cuyo `Origin` coincida exactamente o sea subdominio.

export function parseDomains(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((d) => d.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .filter(Boolean);
}

export function isDomainAllowed(origin: string | null, allowedDomains: string): boolean {
  const allowed = parseDomains(allowedDomains);
  if (allowed.length === 0) return true;
  if (!origin) return false;

  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }
  return allowed.some((d) => host === d || host.endsWith(`.${d}`));
}
