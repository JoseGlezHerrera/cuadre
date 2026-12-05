/**
 * Horario de las bolsas, para saber si un precio puede estar moviéndose («retraso de 15-20 min») o es el
 * último cierre («mercado cerrado»). Horario normal de lunes a viernes en la zona de cada bolsa; los festivos
 * no se conocen: un festivo se ve como mercado abierto sin precio nuevo, y ese precio se marca desactualizado.
 */
import { addDaysIso, localParts, weekdayIso, zonedToUtc } from "./dates";

interface Session {
  tz: string;
  open: number; // minutos desde medianoche, hora local de la bolsa
  close: number;
}

const hm = (h: number, m = 0) => h * 60 + m;
const BERLIN_LONG: Session = { tz: "Europe/Berlin", open: hm(8), close: hm(22) };
const SESSIONS: Record<string, Session> = {
  US: { tz: "America/New_York", open: hm(9, 30), close: hm(16) },
  TO: { tz: "America/Toronto", open: hm(9, 30), close: hm(16) },
  XETRA: { tz: "Europe/Berlin", open: hm(9), close: hm(17, 30) },
  F: BERLIN_LONG,
  STU: BERLIN_LONG,
  MU: BERLIN_LONG,
  BE: BERLIN_LONG,
  DU: BERLIN_LONG,
  HM: BERLIN_LONG,
  HA: BERLIN_LONG,
  LSE: { tz: "Europe/London", open: hm(8), close: hm(16, 30) },
  IR: { tz: "Europe/Dublin", open: hm(8), close: hm(16, 30) },
  PA: { tz: "Europe/Paris", open: hm(9), close: hm(17, 30) },
  AS: { tz: "Europe/Amsterdam", open: hm(9), close: hm(17, 30) },
  BR: { tz: "Europe/Brussels", open: hm(9), close: hm(17, 30) },
  LIS: { tz: "Europe/Lisbon", open: hm(8), close: hm(16, 30) },
  MC: { tz: "Europe/Madrid", open: hm(9), close: hm(17, 30) },
  MI: { tz: "Europe/Rome", open: hm(9), close: hm(17, 30) },
  VI: { tz: "Europe/Vienna", open: hm(9), close: hm(17, 30) },
  SW: { tz: "Europe/Zurich", open: hm(9), close: hm(17, 30) },
  HE: { tz: "Europe/Helsinki", open: hm(10), close: hm(18, 30) },
};

export type Phase = "open" | "closed" | "nav" | "unknown";

export interface MarketPhase {
  phase: Phase;
  /** Último cierre ya ocurrido (para saber si el precio que tienes es el de cierre). */
  lastClose: Date | null;
}

const isWeekday = (iso: string) => {
  const w = weekdayIso(iso);
  return w >= 1 && w <= 5;
};

export const exchangeOf = (code: string) => code.slice(code.lastIndexOf(".") + 1);

/** Zona horaria de la bolsa de un listado (null si no se conoce, o si es un fondo sin horario). */
export const timezoneOf = (code: string): string | null => SESSIONS[exchangeOf(code)]?.tz ?? null;

export function marketPhase(code: string, now: Date): MarketPhase {
  const exchange = exchangeOf(code);
  if (exchange === "EUFUND") return { phase: "nav", lastClose: null };
  const s = SESSIONS[exchange];
  if (!s) return { phase: "unknown", lastClose: null };
  const local = localParts(now, s.tz);
  const minutes = local.hh * 60 + local.mm;
  const open = isWeekday(local.iso) && minutes >= s.open && minutes < s.close;
  // Último cierre: hoy si ya pasó (y es día laborable); si no, el del día laborable anterior
  let day = local.iso;
  if (!(isWeekday(day) && minutes >= s.close)) {
    day = addDaysIso(day, -1);
    while (!isWeekday(day)) day = addDaysIso(day, -1);
  }
  const lastClose = zonedToUtc(day, Math.floor(s.close / 60), s.close % 60, s.tz);
  return { phase: open ? "open" : "closed", lastClose };
}
