/**
 * Calendario de los planes de inversión. Todo con fechas de calendario (AAAA-MM-DD) y aritmética en UTC: los
 * cambios de hora no mueven ningún día. El «hoy» es el del móvil (lo decide quien llama).
 *
 * Como hace Trade Republic, si el día elegido no existe en el mes (29, 30 o 31 en meses cortos) se usa el
 * último día del mes, y si cae en fin de semana o festivo se ejecuta el siguiente día hábil. Festivos: los de
 * TARGET2 (1 ene, Viernes Santo, Lunes de Pascua, 1 may, 25 y 26 dic) más el 24 y el 31 de diciembre, en que
 * cierran las bolsas alemanas en las que opera el bróker.
 */
import { addDaysIso, daysInMonth, weekdayIso } from "../market/dates";

const pad = (n: number) => String(n).padStart(2, "0");
export const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Domingo de Pascua (calendario gregoriano, algoritmo de Meeus/Jones/Butcher). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return isoOf(year, month, day);
}

const holidayCache = new Map<number, Set<string>>();
function holidays(year: number): Set<string> {
  let s = holidayCache.get(year);
  if (!s) {
    const easter = easterSunday(year);
    s = new Set([
      isoOf(year, 1, 1),
      addDaysIso(easter, -2), // Viernes Santo
      addDaysIso(easter, 1), // Lunes de Pascua
      isoOf(year, 5, 1),
      isoOf(year, 12, 24),
      isoOf(year, 12, 25),
      isoOf(year, 12, 26),
      isoOf(year, 12, 31),
    ]);
    holidayCache.set(year, s);
  }
  return s;
}

export const isHoliday = (iso: string) => holidays(Number(iso.slice(0, 4))).has(iso);
export const isBusinessDay = (iso: string) => {
  const wd = weekdayIso(iso);
  return wd !== 0 && wd !== 6 && !isHoliday(iso);
};

/** El mismo día si es hábil; si no, el siguiente hábil. */
export function nextBusinessDay(iso: string): string {
  let d = iso;
  for (let i = 0; i < 10 && !isBusinessDay(d); i++) d = addDaysIso(d, 1);
  return d;
}

/** Día del plan en ese mes: el elegido o, si el mes es más corto, el último. */
export const nominalDate = (y: number, m: number, day: number) => isoOf(y, m, Math.min(day, daysInMonth(y, m)));

export interface Occurrence {
  /** Fecha programada (el día del plan en ese mes): identifica la ejecución, haya o no que moverla. */
  key: string;
  /** Fecha real de la compra: el siguiente día hábil si la programada no lo es. */
  date: string;
}

/**
 * Ejecuciones de un plan mensual en el día `day` programadas desde `from` y cuya compra (el siguiente hábil)
 * cae como tarde en `to`, ambos incluidos. Una programada antes de `from` no cuenta aunque se moviera a
 * después: el plan aún no existía o estaba en pausa ese día.
 */
export function occurrences(day: number, from: string, to: string): Occurrence[] {
  if (to < from) return [];
  const out: Occurrence[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endY = Number(to.slice(0, 4));
  const endM = Number(to.slice(5, 7));
  for (let guard = 0; guard < 1300 && (y < endY || (y === endY && m <= endM)); guard++) {
    const key = nominalDate(y, m, day);
    const date = nextBusinessDay(key);
    if (key >= from && date <= to) out.push({ key, date });
    m++;
    if (m === 13) {
      m = 1;
      y++;
    }
  }
  return out;
}
