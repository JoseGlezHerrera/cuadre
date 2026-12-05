/**
 * Textos de la interfaz de las cotizaciones: de dónde sale cada precio, de cuándo es y si está al día.
 * Solo texto (la interfaz lo pinta escapado), venga lo que venga del proveedor.
 */
import { exchangeOf } from "./hours";
import type { Listing, MarketErrorKind } from "./types";
import type { LivePrice } from "./valuation";

const EXCHANGES: Record<string, string> = {
  US: "EE. UU.",
  TO: "Toronto",
  XETRA: "Xetra",
  F: "Fráncfort",
  STU: "Stuttgart",
  MU: "Múnich",
  BE: "Berlín",
  DU: "Düsseldorf",
  HM: "Hamburgo",
  HA: "Hannover",
  LSE: "Londres",
  IR: "Dublín",
  PA: "París",
  AS: "Ámsterdam",
  BR: "Bruselas",
  LIS: "Lisboa",
  MC: "Madrid",
  MI: "Milán",
  VI: "Viena",
  SW: "Suiza",
  HE: "Helsinki",
  EUFUND: "Fondos (valor liquidativo)",
};

/** «Fráncfort», «EE. UU.»… (el código tal cual si no se conoce). */
export const exchangeName = (code: string) => EXCHANGES[exchangeOf(code)] ?? exchangeOf(code);

const TYPES: Record<Listing["type"], string> = { stock: "Acción", etf: "ETF", fund: "Fondo", index: "Índice", other: "Otro" };
export const listingKind = (t: Listing["type"]) => TYPES[t];

const MIN = 60_000;

/** «hace 5 min», «hace 2 h», «hace 3 días». Un instante en el futuro (reloj adelantado) cuenta como ahora. */
export function ago(iso: string, now: Date): string {
  const ms = now.getTime() - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const min = Math.floor(ms / MIN);
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? "hace 1 día" : `hace ${d} días`;
}

const timeFmt = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });
const dayFmt = new Intl.DateTimeFormat("es-ES", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Hora del móvil: «15:42». */
export const clockTime = (iso: string) => timeFmt.format(new Date(iso));
/** Día de calendario (AAAA-MM-DD): «vie, 4 dic». */
export const dayName = (isoDay: string) => dayFmt.format(new Date(`${isoDay.slice(0, 10)}T12:00:00Z`)).replace(/\./g, "");

const sameLocalDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** «15:42» si es de hoy; si no, «vie, 4 dic, 22:00». */
export function whenText(iso: string, now: Date): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  if (sameLocalDay(d, now)) return clockTime(iso);
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return `${dayName(local)}, ${clockTime(iso)}`;
}

/** «de las 15:42» si es de hoy; si no, «del vie, 4 dic, 22:00». */
export function atText(iso: string, now: Date): string {
  const w = whenText(iso, now);
  return w.includes(",") ? `del ${w}` : `de las ${w}`;
}

export interface PriceNote {
  text: string;
  /** ok: al día · info: lo normal para ese tipo de precio · warn: hay que mirarlo */
  tone: "ok" | "info" | "warn";
}

/** De dónde sale el precio de una posición y de cuándo es. */
export function priceNote(l: LivePrice, now: Date): PriceNote {
  switch (l.status) {
    case "fresh":
      return { text: `En bolsa: precio de las ${clockTime(l.at)} (${ago(l.at, now)})`, tone: "ok" };
    case "closed":
      return { text: `Mercado cerrado: último precio ${atText(l.at, now)}`, tone: "info" };
    case "nav":
      return { text: `Valor liquidativo del ${dayName(l.at)}`, tone: "info" };
    case "stale":
      return {
        text: l.source === "nav" ? `Desactualizado: valor liquidativo del ${dayName(l.at)}` : `Desactualizado: último precio ${atText(l.at, now)}`,
        tone: "warn",
      };
    case "manual":
      return { text: `Precio puesto a mano el ${dayName(l.at)}`, tone: "info" };
    case "fallback":
      return { text: `Sin precio automático: el de tu última operación (${dayName(l.at)})`, tone: "warn" };
  }
}

const SYMBOLS: Record<string, string> = { EUR: "€", USD: "$", GBP: "£", GBX: "p", CHF: "CHF", JPY: "¥", CAD: "C$", SEK: "kr", NOK: "kr", DKK: "kr" };
const num = (v: string, max: number) => Number(v).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: max });

/** «47,00 $» (precio en su moneda, para enseñar de dónde sale el precio en euros). */
export function nativeMoney(amount: string, currency: string): string {
  const sym = SYMBOLS[currency] ?? currency;
  return `${num(amount, 4)} ${sym}`;
}

/** «1 € = 1,0846 $ (BCE, vie, 4 dic)»: el cambio aplicado, para que se vea cuál es. */
export function fxText(l: Pick<LivePrice, "currency" | "rate">): string {
  if (!l.rate) return "";
  const per = l.currency === "GBX" ? `${num(String(Number(l.rate.perEur) * 100), 2)} p` : nativeMoney(l.rate.perEur, l.currency);
  return `1 € = ${per} (BCE, ${dayName(l.rate.date)})`;
}

/** Qué hacer ante cada error del último refresco. */
export const ERROR_HELP: Partial<Record<MarketErrorKind, string>> = {
  "no-key": "Falta tu clave de EODHD.",
  unauthorized: "EODHD no acepta tu clave. Revisa que esté bien copiada o pon otra.",
  forbidden: "Tu plan de EODHD no incluye alguno de estos valores.",
  quota: "Se han acabado las peticiones de hoy de tu plan de EODHD. Se reanudan a medianoche (hora GMT).",
  "rate-limit": "EODHD pide esperar un poco entre peticiones. Se volverá a intentar solo.",
  offline: "Sin conexión: se muestran los últimos precios guardados.",
  timeout: "EODHD no ha respondido a tiempo. Se volverá a intentar solo.",
  server: "EODHD ha respondido con un error. Se volverá a intentar más tarde.",
  "bad-response": "La respuesta de EODHD no era válida y se ha descartado. Se volverá a intentar más tarde.",
  unavailable: "Las cotizaciones en línea no están disponibles en este dispositivo.",
};
