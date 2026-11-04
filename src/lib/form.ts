// Helpers de lectura de FormData con coerción segura
export function fStr(fd: FormData, key: string, fallback = ""): string {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : fallback;
}

export function fInt(fd: FormData, key: string, fallback = 0): number {
  const raw = fStr(fd, key);
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function fOptInt(fd: FormData, key: string): number | null {
  const raw = fStr(fd, key);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function fBool(fd: FormData, key: string): boolean {
  return fStr(fd, key) === "on" || fStr(fd, key) === "true";
}

export function fEnum<T extends readonly string[]>(
  fd: FormData,
  key: string,
  allowed: T,
  fallback: T[number],
): T[number] {
  const v = fStr(fd, key);
  return (allowed as readonly string[]).includes(v) ? (v as T[number]) : fallback;
}

export function parseHours(fd: FormData): Array<{ day: number; openMinutes: number; closeMinutes: number }> {
  const out: Array<{ day: number; openMinutes: number; closeMinutes: number }> = [];
  for (let day = 0; day < 7; day++) {
    const open = fOptInt(fd, `open-${day}`);
    const close = fOptInt(fd, `close-${day}`);
    if (open == null || close == null) continue;
    if (close <= open) continue;
    out.push({ day, openMinutes: open, closeMinutes: close });
  }
  return out;
}
