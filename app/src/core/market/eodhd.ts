/**
 * Proveedor EODHD (eodhd.com). Aquí se decide qué se pide y se valida todo lo que vuelve; el plugin nativo
 * pone la clave y hace la petición. Cuota: 1 llamada por valor en precios, búsqueda e históricos; 0 la de
 * la cuenta. Los precios en bolsa llegan con 15-20 minutos de retraso.
 *
 * Documentación: https://eodhd.com/financial-apis (API de precios en directo, EOD, búsqueda y usuario).
 */
import { Big } from "../money";
import { addDaysIso, todayUtcIso } from "./dates";
import { intIn, isObj, isoDate, positiveDecimal, text } from "./schema";
import {
  CODE_RE,
  CURRENCY_RE,
  ISIN_RE,
  MarketError,
  type AccountInfo,
  type Listing,
  type ListingType,
  type MarketRequest,
  type MarketTransport,
  type Quote,
  type QuoteProvider,
  type QuoteResult,
} from "./types";

export const EODHD_ID = "eodhd";
const MAX_BODY = 2_000_000;
/** Valores por petición de precios (todos cuestan 1 llamada cada uno; así la URL no crece sin fin). */
export const REALTIME_BATCH = 15;
/** Ventana fija para el valor liquidativo de un fondo: las dos últimas cifras publicadas caben de sobra. */
const NAV_WINDOW_DAYS = 14;
const MAX_PRICE = 10_000_000;
const MIN_TIMESTAMP = Date.UTC(2000, 0, 1) / 1000;

export const isFundListing = (l: Pick<Listing, "code" | "type">) => l.type === "fund" || l.code.endsWith(".EUFUND");

/** Estado HTTP → error comprensible. */
export function errorFor(status: number): MarketError {
  switch (status) {
    case 401:
      return new MarketError("unauthorized", "La clave de EODHD no es válida. Revísala en Ajustes.");
    case 402:
      return new MarketError("quota", "Se han acabado las llamadas de hoy de tu plan de EODHD. Se reinician a medianoche (hora GMT).");
    case 403:
      return new MarketError("forbidden", "Tu plan de EODHD no incluye este dato.");
    case 404:
      return new MarketError("not-found", "EODHD no tiene cotización para este valor.");
    case 429:
      return new MarketError("rate-limit", "EODHD pide esperar un poco antes de volver a preguntar.");
    default:
      return new MarketError("server", `EODHD no ha respondido bien (error ${status}). Se volverá a intentar más tarde.`);
  }
}

const badResponse = () => new MarketError("bad-response", "La respuesta de EODHD no tiene el formato esperado.");

function parseJson(body: string): unknown {
  if (body.length > MAX_BODY) throw badResponse();
  try {
    return JSON.parse(body);
  } catch {
    throw badResponse();
  }
}

/** Moneda tal como la usa la app: «GBp»/«GBX» (peniques) se distingue de «GBP» (libras). */
export function normCurrency(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s === "GBp" || s === "GBX" || s === "GBx") return "GBX";
  const u = s.toUpperCase();
  return CURRENCY_RE.test(u) ? u : null;
}

function listingType(v: unknown, exchange: string): ListingType {
  if (exchange === "EUFUND") return "fund";
  const t = typeof v === "string" ? v.toLowerCase() : "";
  if (t.includes("etf")) return "etf";
  if (t.includes("fund")) return "fund";
  if (t.includes("index")) return "index";
  if (t.includes("stock") || t.includes("share") || t.includes("preferred")) return "stock";
  return "other";
}

// ---------- Búsqueda (por ISIN o por nombre) ----------

export function parseSearch(body: string): Listing[] {
  const raw = parseJson(body);
  if (!Array.isArray(raw)) throw badResponse();
  const seen = new Set<string>();
  const out: Listing[] = [];
  for (const r of raw.slice(0, 100)) {
    if (!isObj(r)) continue;
    const ticker = typeof r.Code === "string" ? r.Code.trim().toUpperCase() : "";
    const exchange = typeof r.Exchange === "string" ? r.Exchange.trim().toUpperCase() : "";
    const code = `${ticker}.${exchange}`;
    if (!CODE_RE.test(code) || seen.has(code)) continue;
    const currency = normCurrency(r.Currency);
    if (!currency) continue;
    const isinRaw = typeof r.ISIN === "string" ? r.ISIN.trim().toUpperCase() : "";
    seen.add(code);
    out.push({
      code,
      name: text(r.Name, 120) || ticker,
      exchange,
      currency,
      type: listingType(r.Type, exchange),
      isin: ISIN_RE.test(isinRaw) ? isinRaw : null,
      country: text(r.Country, 40),
    });
  }
  return out;
}

/** Países cuyos valores cotizan sobre todo en bolsas europeas (para elegir Xetra antes que Fráncfort). */
const EUROPE = new Set(
  "AT BE BG CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK".split(" "),
);
const EUR_VENUES_EU = ["XETRA", "F", "PA", "AS", "MC", "MI", "BR", "LIS", "VI", "IR", "HE", "STU", "MU", "BE", "DU", "HM", "HA"];
// Fuera de Europa, Fráncfort primero: cotiza hasta las 22:00, como Trade Republic (Xetra cierra a las 17:30)
const EUR_VENUES_OTHER = ["F", "XETRA", "STU", "MU", "BE", "DU", "HM", "HA", "PA", "AS", "MC", "MI", "BR", "LIS", "VI", "IR", "HE"];

/**
 * Ordena los listados de un ISIN: fondos con su valor liquidativo, luego en euros (la moneda de tu cuenta),
 * luego la bolsa principal en su moneda (habrá que convertir con el cambio del BCE).
 */
export function rankListings(isin: string, listings: readonly Listing[]): Listing[] {
  const venues = EUROPE.has(isin.slice(0, 2)) ? EUR_VENUES_EU : EUR_VENUES_OTHER;
  const score = (l: Listing): number => {
    if (l.exchange === "EUFUND") return 1000;
    if (l.currency === "EUR") {
      const i = venues.indexOf(l.exchange);
      return 500 + (i >= 0 ? venues.length - i : 0);
    }
    if (l.exchange === "US" || l.exchange === "LSE") return 200;
    return 100;
  };
  return listings
    .filter((l) => l.isin === null || l.isin === isin)
    .filter((l) => l.type !== "index")
    .map((l, i) => ({ l, s: score(l), i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.l);
}

// ---------- Precios en bolsa (con retraso) ----------

function quoteFrom(r: Record<string, unknown>, currency: string, fetchedAt: Date): Quote | null {
  const price = positiveDecimal(r.close, MAX_PRICE);
  const ts = intIn(r.timestamp, MIN_TIMESTAMP, Math.floor(fetchedAt.getTime() / 1000) + 86_400);
  if (price === null || ts === null) return null;
  return {
    code: String(r.code),
    price,
    previousClose: positiveDecimal(r.previousClose, MAX_PRICE),
    currency,
    at: new Date(ts * 1000).toISOString(),
    fetchedAt: fetchedAt.toISOString(),
    kind: "live",
  };
}

/** Respuesta de /real-time: un objeto (un valor) o una lista. Lo que no llega o viene con «NA» es un error de ese valor. */
export function parseRealtime(body: string, listings: readonly Pick<Listing, "code" | "currency">[], fetchedAt: Date): QuoteResult {
  const raw = parseJson(body);
  const items = Array.isArray(raw) ? raw : isObj(raw) ? [raw] : null;
  if (!items) throw badResponse();
  const wanted = new Map(listings.map((l) => [l.code, l.currency]));
  const out: QuoteResult = new Map();
  for (const r of items.slice(0, 200)) {
    if (!isObj(r) || typeof r.code !== "string") continue;
    const code = r.code.trim().toUpperCase();
    const currency = wanted.get(code);
    if (!currency || out.has(code)) continue;
    const q = quoteFrom({ ...r, code }, currency, fetchedAt);
    out.set(code, q ?? new MarketError("not-found", "EODHD no tiene un precio válido para este valor ahora mismo."));
  }
  for (const l of listings) {
    if (!out.has(l.code)) out.set(l.code, new MarketError("not-found", "EODHD no ha devuelto precio para este valor."));
  }
  return out;
}

// ---------- Valor liquidativo de fondos (cierre diario) ----------

export interface Bar {
  date: string;
  close: string;
}

export function parseEod(body: string, maxBars = 20_000): Bar[] {
  const raw = parseJson(body);
  if (!Array.isArray(raw)) throw badResponse();
  const byDate = new Map<string, string>();
  for (const r of raw.slice(0, maxBars)) {
    if (!isObj(r)) continue;
    const date = isoDate(r.date);
    const close = positiveDecimal(r.close, MAX_PRICE);
    if (date && close) byDate.set(date, close);
  }
  return [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Precios intradía (cada 5 minutos): instantes dentro de la ventana pedida y precios válidos. */
export function parseIntraday(body: string, from: number, to: number): { t: number; close: string }[] {
  const raw = parseJson(body);
  if (!Array.isArray(raw)) throw badResponse();
  const out = new Map<number, string>();
  for (const r of raw.slice(0, 5000)) {
    if (!isObj(r)) continue;
    const t = intIn(r.timestamp, from - 86_400, to + 86_400);
    const close = positiveDecimal(r.close, MAX_PRICE);
    if (t !== null && close) out.set(t, close);
  }
  return [...out].map(([t, close]) => ({ t, close })).sort((a, b) => a.t - b.t);
}

export function navQuote(bars: readonly Bar[], code: string, currency: string, fetchedAt: Date): Quote | MarketError {
  const today = todayUtcIso(fetchedAt);
  const valid = bars.filter((b) => b.date <= today);
  const last = valid[valid.length - 1];
  if (!last) return new MarketError("not-found", "EODHD no tiene valor liquidativo reciente para este fondo.");
  const prev = valid[valid.length - 2];
  return {
    code,
    price: last.close,
    previousClose: prev?.close ?? null,
    currency,
    at: `${last.date}T00:00:00.000Z`,
    fetchedAt: fetchedAt.toISOString(),
    kind: "nav",
  };
}

// ---------- Cuenta (0 llamadas) ----------

export function parseUser(body: string): AccountInfo {
  const raw = parseJson(body);
  if (!isObj(raw)) throw badResponse();
  const limit = intIn(raw.dailyRateLimit, 0, 100_000_000);
  const used = intIn(raw.apiRequests, 0, 100_000_000);
  if (limit === null || used === null) throw badResponse();
  const extra = intIn(raw.extraLimit, 0, 100_000_000) ?? 0;
  const mode = raw.subscriptionMode;
  return {
    dailyLimit: limit + extra,
    used,
    usedDate: isoDate(raw.apiRequestsDate) ?? "",
    plan: mode === "free" || mode === "paid" || mode === "trial" ? mode : "unknown",
  };
}

// ---------- El proveedor ----------

export function createEodhd(transport: MarketTransport): QuoteProvider {
  async function call(req: MarketRequest): Promise<string> {
    const r = await transport.request(req);
    if (r.status !== 200) throw errorFor(r.status);
    if (typeof r.body !== "string") throw badResponse();
    return r.body;
  }

  const global = (e: MarketError) => e.kind === "unauthorized" || e.kind === "quota" || e.kind === "rate-limit" || e.kind === "no-key" || e.kind === "offline" || e.kind === "unavailable";

  async function live(batch: Pick<Listing, "code" | "currency">[], now: Date, out: QuoteResult): Promise<MarketError | null> {
    try {
      const body = await call({ endpoint: "eodhd.realtime", codes: batch.map((l) => l.code) });
      for (const [k, v] of parseRealtime(body, batch, now)) out.set(k, v);
      return null;
    } catch (e) {
      const err = e instanceof MarketError ? e : badResponse();
      // Un valor desconocido puede tumbar la petición entera: se reparte de uno en uno (cuesta lo mismo)
      if ((err.kind === "not-found" || err.kind === "forbidden") && batch.length > 1) {
        for (const l of batch) {
          const stop = await live([l], now, out);
          if (stop) return stop;
        }
        return null;
      }
      for (const l of batch) out.set(l.code, err);
      return global(err) ? err : null;
    }
  }

  return {
    id: EODHD_ID,
    label: "EODHD",

    async findByIsin(isin) {
      if (!ISIN_RE.test(isin)) throw new MarketError("bad-response", "ISIN no válido");
      try {
        return rankListings(isin, parseSearch(await call({ endpoint: "eodhd.search", query: isin, limit: 50 })));
      } catch (e) {
        if (e instanceof MarketError && e.kind === "not-found") return [];
        throw e;
      }
    },

    async quotes(listings, now) {
      const out: QuoteResult = new Map();
      const valid = listings.filter((l) => CODE_RE.test(l.code));
      for (const l of listings) if (!CODE_RE.test(l.code)) out.set(l.code, new MarketError("bad-response", "Símbolo no válido"));
      const funds = valid.filter(isFundListing);
      const stocks = valid.filter((l) => !isFundListing(l));
      let stop: MarketError | null = null;
      for (let i = 0; i < stocks.length && !stop; i += REALTIME_BATCH) {
        stop = await live(stocks.slice(i, i + REALTIME_BATCH), now, out);
      }
      const today = todayUtcIso(now);
      for (const f of funds) {
        if (stop) {
          out.set(f.code, stop);
          continue;
        }
        try {
          const body = await call({ endpoint: "eodhd.eod", code: f.code, from: addDaysIso(today, -NAV_WINDOW_DAYS), to: today });
          out.set(f.code, navQuote(parseEod(body, 200), f.code, f.currency, now));
        } catch (e) {
          const err = e instanceof MarketError ? e : badResponse();
          out.set(f.code, err);
          if (global(err)) stop = err;
        }
      }
      // Lo que quedó sin pedir tras un error general (cuota, clave, sin conexión) lleva ese error
      if (stop) for (const l of stocks) if (!out.has(l.code)) out.set(l.code, stop);
      return out;
    },

    async account() {
      return parseUser(await call({ endpoint: "eodhd.user" }));
    },

    async history(listing, from, to, maxBars = 1000) {
      if (!CODE_RE.test(listing.code)) throw new MarketError("bad-response", "Símbolo no válido");
      return parseEod(await call({ endpoint: "eodhd.eod", code: listing.code, from, to }), maxBars);
    },

    async search(query) {
      // Llega ya limpio (normalizeQuery); aquí solo se comprueba
      if (!/^[\p{L}\p{N} .&'-]{2,40}$/u.test(query) || !query.trim()) throw new MarketError("bad-response", "Búsqueda no válida");
      try {
        return parseSearch(await call({ endpoint: "eodhd.search", query, limit: 20 }));
      } catch (e) {
        if (e instanceof MarketError && e.kind === "not-found") return [];
        throw e;
      }
    },

    async intraday(listing, from, to) {
      if (!CODE_RE.test(listing.code) || !(to > from)) throw new MarketError("bad-response", "Petición no válida");
      return parseIntraday(await call({ endpoint: "eodhd.intraday", code: listing.code, from, to }), from, to);
    },

    cost(listings) {
      return listings.filter((l) => CODE_RE.test(l.code)).length;
    },
  };
}

/** Variación porcentual exacta (para mostrar). */
export const changePct = (price: string, prev: string | null): number | null =>
  prev && new Big(prev).gt(0) ? Number(new Big(price).minus(prev).div(prev).toFixed(8)) : null;
