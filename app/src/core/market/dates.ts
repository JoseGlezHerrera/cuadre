/**
 * Fechas sin sorpresas: los días se cuentan como fechas de calendario (YYYY-MM-DD en UTC), nunca sumando
 * horas, así un cambio de hora no salta ni repite un día. La hora local de cada bolsa se calcula con Intl.
 */
const DAY_MS = 86_400_000;

export const todayUtcIso = (d: Date) => d.toISOString().slice(0, 10);

export function addDaysIso(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetweenIso(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** 0 = domingo ... 6 = sábado, de una fecha de calendario. */
export const weekdayIso = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export interface LocalParts {
  y: number;
  m: number; // 1-12
  d: number;
  hh: number;
  mm: number;
  iso: string; // YYYY-MM-DD local
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    fmtCache.set(tz, f);
  }
  return f;
}

/** Fecha y hora de pared en una zona horaria. */
export function localParts(at: Date, tz: string): LocalParts {
  const p: Record<string, number> = {};
  for (const x of formatter(tz).formatToParts(at)) if (x.type !== "literal") p[x.type] = Number(x.value);
  const iso = `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  return { y: p.year, m: p.month, d: p.day, hh: p.hour, mm: p.minute, iso };
}

/** Instante UTC de una hora de pared en una zona (resuelve los cambios de hora con dos pasadas). */
export function zonedToUtc(iso: string, hh: number, mm: number, tz: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let t = wall;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(t), tz);
    const seen = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm);
    t += wall - seen;
  }
  return new Date(t);
}

/** Fecha de calendario local del dispositivo (el «hoy» del usuario). */
export const deviceIsoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
