/**
 * Caché de cotizaciones: listados encontrados para cada ISIN, últimos precios, tipos de cambio, cuota del
 * proveedor y pausas tras errores. Vive en un archivo aparte de tus datos (no entra en la copia de seguridad,
 * se puede perder sin pasar nada) en el almacenamiento privado de la app, y se borra con «Borrar todos los
 * datos»: dice qué valores tienes. Al cargarlo se valida entero, como todo lo que viene de fuera.
 */
import { CODE_RE, CURRENCY_RE, ISIN_RE, type AccountInfo, type FxRate, type Listing, type ListingType, type MarketErrorKind, type Quote } from "./types";
import type { Cooldown } from "./refresh";
import { intIn, isObj, isoDate, isoDateTime, positiveDecimal, text } from "./schema";

export interface ResolvedIsin {
  isin: string;
  listings: Listing[]; // ordenados: el primero es el que se usa si no eliges otro (vacío: no encontrado)
  resolvedAt: string;
}

/** Cierres diarios de un listado (ventana que acaba el día en que se pidió). */
export interface HistoryEntry {
  code: string;
  fetchedAt: string;
  from: string;
  bars: { date: string; close: string }[];
}

/** Serie del cambio del BCE de una moneda. */
export interface FxSeries {
  currency: string;
  fetchedAt: string;
  points: { date: string; perEur: string }[];
}

/** Resultados de una búsqueda (para no gastar otra llamada si repites la misma). */
export interface SearchEntry {
  query: string;
  at: string;
  results: Listing[];
}

export interface MarketCache {
  version: 1;
  resolved: ResolvedIsin[];
  quotes: Quote[];
  rates: FxRate[];
  account: AccountInfo | null;
  usage: { day: string; calls: number }; // llamadas hechas desde este móvil en el día (UTC)
  cooldown: Cooldown | null;
  lastError: { kind: MarketErrorKind; message: string; at: string } | null;
  lastRefresh: string | null;
  history: HistoryEntry[];
  fxHistory: FxSeries[];
  searches: SearchEntry[];
}

export const emptyCache = (): MarketCache => ({
  version: 1,
  resolved: [],
  quotes: [],
  rates: [],
  account: null,
  usage: { day: "", calls: 0 },
  cooldown: null,
  lastError: null,
  lastRefresh: null,
  history: [],
  fxHistory: [],
  searches: [],
});

const MAX_RESOLVED = 500;
const MAX_QUOTES = 1000;
export const MAX_HISTORY = 50;
const MAX_BARS = 400;
const MAX_POINTS = 300;
const TYPES: ListingType[] = ["stock", "etf", "fund", "index", "other"];
const KINDS: MarketErrorKind[] = [
  "unavailable", "no-key", "unauthorized", "quota", "forbidden", "not-found", "rate-limit", "timeout", "offline", "server", "bad-response",
];

function readListing(v: unknown): Listing | null {
  if (!isObj(v)) return null;
  const code = typeof v.code === "string" && CODE_RE.test(v.code) ? v.code : null;
  const currency = typeof v.currency === "string" && CURRENCY_RE.test(v.currency) ? v.currency : null;
  if (!code || !currency || !TYPES.includes(v.type as ListingType)) return null;
  return {
    code,
    name: text(v.name, 120),
    exchange: code.slice(code.lastIndexOf(".") + 1),
    currency,
    type: v.type as ListingType,
    isin: typeof v.isin === "string" && ISIN_RE.test(v.isin) ? v.isin : null,
    country: text(v.country, 40),
  };
}

function readQuote(v: unknown): Quote | null {
  if (!isObj(v)) return null;
  const code = typeof v.code === "string" && CODE_RE.test(v.code) ? v.code : null;
  const currency = typeof v.currency === "string" && CURRENCY_RE.test(v.currency) ? v.currency : null;
  const price = positiveDecimal(v.price);
  const at = isoDateTime(v.at);
  const fetchedAt = isoDateTime(v.fetchedAt);
  if (!code || !currency || !price || !at || !fetchedAt || (v.kind !== "live" && v.kind !== "nav")) return null;
  return { code, price, previousClose: positiveDecimal(v.previousClose), currency, at, fetchedAt, kind: v.kind };
}

function readRate(v: unknown): FxRate | null {
  if (!isObj(v)) return null;
  const currency = typeof v.currency === "string" && CURRENCY_RE.test(v.currency) ? v.currency : null;
  const perEur = positiveDecimal(v.perEur, 1_000_000);
  const date = isoDate(v.date);
  const fetchedAt = isoDateTime(v.fetchedAt);
  return currency && perEur && date && fetchedAt ? { currency, perEur, date, fetchedAt } : null;
}

function readAccount(v: unknown): AccountInfo | null {
  if (!isObj(v)) return null;
  const dailyLimit = intIn(v.dailyLimit, 0, 100_000_000);
  const used = intIn(v.used, 0, 100_000_000);
  const plan = v.plan === "free" || v.plan === "paid" || v.plan === "trial" ? v.plan : "unknown";
  if (dailyLimit === null || used === null) return null;
  return { dailyLimit, used, usedDate: isoDate(v.usedDate) ?? "", plan };
}

function readCooldown(v: unknown): Cooldown | null {
  if (!isObj(v) || !KINDS.includes(v.kind as MarketErrorKind)) return null;
  const until = v.until === null ? null : isoDateTime(v.until);
  if (v.until !== null && until === null) return null;
  return { kind: v.kind as MarketErrorKind, until, attempt: intIn(v.attempt, 0, 50) ?? 0 };
}

export const MAX_SEARCHES = 40;

function readSearch(v: unknown): SearchEntry | null {
  if (!isObj(v) || typeof v.query !== "string" || !v.query || v.query.length > 40) return null;
  const at = isoDateTime(v.at);
  if (!at || !Array.isArray(v.results)) return null;
  return { query: v.query, at, results: v.results.slice(0, 30).map(readListing).filter((l): l is Listing => !!l) };
}

function readHistory(v: unknown): HistoryEntry | null {
  if (!isObj(v) || typeof v.code !== "string" || !CODE_RE.test(v.code)) return null;
  const fetchedAt = isoDateTime(v.fetchedAt);
  const from = isoDate(v.from);
  if (!fetchedAt || !from || !Array.isArray(v.bars)) return null;
  const bars = new Map<string, string>();
  for (const b of v.bars.slice(-MAX_BARS)) {
    if (!isObj(b)) continue;
    const date = isoDate(b.date);
    const close = positiveDecimal(b.close);
    if (date && close) bars.set(date, close);
  }
  return { code: v.code, fetchedAt, from, bars: [...bars].map(([date, close]) => ({ date, close })).sort((a, b) => (a.date < b.date ? -1 : 1)) };
}

function readSeries(v: unknown): FxSeries | null {
  if (!isObj(v) || typeof v.currency !== "string" || !CURRENCY_RE.test(v.currency)) return null;
  const fetchedAt = isoDateTime(v.fetchedAt);
  if (!fetchedAt || !Array.isArray(v.points)) return null;
  const points = new Map<string, string>();
  for (const p of v.points.slice(-MAX_POINTS)) {
    if (!isObj(p)) continue;
    const date = isoDate(p.date);
    const perEur = positiveDecimal(p.perEur, 1_000_000);
    if (date && perEur) points.set(date, perEur);
  }
  return { currency: v.currency, fetchedAt, points: [...points].map(([date, perEur]) => ({ date, perEur })).sort((a, b) => (a.date < b.date ? -1 : 1)) };
}

/** Caché guardada → validada. Lo que no cuadra se descarta (es una caché: se vuelve a pedir). */
export function readCache(json: string): MarketCache {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return emptyCache();
  }
  if (!isObj(raw) || raw.version !== 1) return emptyCache();
  const resolved: ResolvedIsin[] = [];
  const seenIsin = new Set<string>();
  for (const r of Array.isArray(raw.resolved) ? raw.resolved.slice(0, MAX_RESOLVED) : []) {
    if (!isObj(r) || typeof r.isin !== "string" || !ISIN_RE.test(r.isin) || seenIsin.has(r.isin)) continue;
    const at = isoDateTime(r.resolvedAt);
    if (!at) continue;
    seenIsin.add(r.isin);
    const listings = (Array.isArray(r.listings) ? r.listings.slice(0, 50) : []).map(readListing).filter((l): l is Listing => !!l);
    resolved.push({ isin: r.isin, listings, resolvedAt: at });
  }
  const quotes = new Map<string, Quote>();
  for (const q of Array.isArray(raw.quotes) ? raw.quotes.slice(0, MAX_QUOTES) : []) {
    const v = readQuote(q);
    if (v) quotes.set(v.code, v);
  }
  const rates = new Map<string, FxRate>();
  for (const r of Array.isArray(raw.rates) ? raw.rates.slice(0, 50) : []) {
    const v = readRate(r);
    if (v) rates.set(v.currency, v);
  }
  const u = isObj(raw.usage) ? raw.usage : {};
  const le = isObj(raw.lastError) ? raw.lastError : null;
  const leAt = le ? isoDateTime(le.at) : null;
  return {
    version: 1,
    resolved,
    quotes: [...quotes.values()],
    rates: [...rates.values()],
    account: readAccount(raw.account),
    usage: { day: isoDate(u.day) ?? "", calls: intIn(u.calls, 0, 100_000_000) ?? 0 },
    cooldown: readCooldown(raw.cooldown),
    lastError: le && leAt && KINDS.includes(le.kind as MarketErrorKind) ? { kind: le.kind as MarketErrorKind, message: text(le.message, 300), at: leAt } : null,
    lastRefresh: isoDateTime(raw.lastRefresh),
    history: (Array.isArray(raw.history) ? raw.history.slice(-MAX_HISTORY) : []).map(readHistory).filter((h): h is HistoryEntry => !!h),
    fxHistory: (Array.isArray(raw.fxHistory) ? raw.fxHistory.slice(-30) : []).map(readSeries).filter((s): s is FxSeries => !!s),
    searches: (Array.isArray(raw.searches) ? raw.searches.slice(-MAX_SEARCHES) : []).map(readSearch).filter((s): s is SearchEntry => !!s),
  };
}

export const serializeCache = (c: MarketCache) => JSON.stringify(c);
