/**
 * Precio que usa la cartera para cada valor y de dónde sale. Con las cotizaciones en línea encendidas:
 * precio automático (en bolsa o valor liquidativo) → precio que pusiste a mano → precio de tu última
 * operación en el CSV, avisando de que no es automático. Apagadas, como siempre: solo el precio a mano.
 * Todo con decimales exactos; se redondea a céntimos solo al sumar valores, igual que el resto de la cartera.
 */
import { Big, ZERO, big } from "../money";
import type { PriceEntry, Tx } from "../types";
import { localParts } from "./dates";
import { toEur } from "./ecb";
import { marketPhase, timezoneOf } from "./hours";
import type { FxRate, Quote } from "./types";

export type PriceSource = "live" | "nav" | "manual" | "csv";

/**
 * fresh: precio en bolsa reciente (con su retraso) · closed: último cierre, mercado cerrado ·
 * nav: valor liquidativo diario · stale: debería haber uno más nuevo · fallback: no es automático
 */
export type PriceStatus = "fresh" | "closed" | "nav" | "stale" | "fallback" | "manual";

export interface LivePrice {
  symbol: string; // ISIN
  priceEur: string;
  source: PriceSource;
  status: PriceStatus;
  at: string; // ISO: momento del precio (o día, para valores liquidativos y precios del CSV)
  code: string | null;
  currency: string; // moneda del precio original
  nativePrice: string;
  rate: FxRate | null; // cambio aplicado si no cotiza en euros
  prevCloseEur: string | null;
  sessionDay: string | null; // día (hora de la bolsa) del precio: para «hoy» frente a «última sesión»
}

export interface MarketInputs {
  enabled: boolean;
  /** Listado elegido para cada ISIN (null: sin cotización automática). */
  codes: ReadonlyMap<string, string | null>;
  quotes: ReadonlyMap<string, Quote>;
  rates: ReadonlyMap<string, FxRate>;
}

const HOUR = 3_600_000;
/** Con el mercado abierto, un precio con más de 3 h es raro (festivo, valor sin negociación o fallo). */
const OPEN_STALE_MS = 3 * HOUR;
/** Sin actualizar en un día entero: desactualizado, esté como esté el mercado. */
const FETCH_STALE_MS = 24 * HOUR;
/** Un valor liquidativo de hace más de 5 días es viejo. */
const NAV_STALE_MS = 5 * 24 * HOUR;
/**
 * Precio por acción en euros con 10 decimales: al convertir de otra moneda la división puede no acabar, y el
 * simulador y los campos de precio admiten hasta 12. El error es menor de 0,0000000001 € por acción.
 */
const PRICE_DP = 10;
const perShare = (b: Big) => b.round(PRICE_DP).toFixed();

/** Último precio por acción de tus operaciones de compra o venta en euros, por ISIN. */
export function lastTradePrices(txs: readonly Pick<Tx, "symbol" | "op" | "price" | "currency" | "ts" | "date">[]): Map<string, { price: string; date: string }> {
  const out = new Map<string, { price: string; date: string; ts: string }>();
  for (const t of txs) {
    if (!t.symbol || (t.op !== "buy" && t.op !== "sell") || !t.price || t.currency !== "EUR") continue;
    if (!big(t.price).gt(0)) continue;
    const prev = out.get(t.symbol);
    if (!prev || prev.ts < t.ts) out.set(t.symbol, { price: perShare(big(t.price)), date: t.date, ts: t.ts });
  }
  return new Map([...out].map(([k, v]) => [k, { price: v.price, date: v.date }]));
}

function statusOf(q: Quote, now: Date): { status: PriceStatus; sessionDay: string | null } {
  if (q.kind === "nav") {
    const at = Date.parse(q.at);
    return { status: now.getTime() - at > NAV_STALE_MS ? "stale" : "nav", sessionDay: q.at.slice(0, 10) };
  }
  const { phase } = marketPhase(q.code, now);
  const at = Date.parse(q.at);
  const fetched = Date.parse(q.fetchedAt);
  const sessionDay = dayAt(q.code, new Date(at));
  if (now.getTime() - fetched > FETCH_STALE_MS) return { status: "stale", sessionDay };
  if (phase === "open") return { status: now.getTime() - at > OPEN_STALE_MS ? "stale" : "fresh", sessionDay };
  if (phase === "closed") return { status: "closed", sessionDay };
  return { status: now.getTime() - at > OPEN_STALE_MS ? "closed" : "fresh", sessionDay };
}

/** Día de la sesión de un instante, en la hora de su bolsa (en UTC si no se conoce la bolsa). */
function dayAt(code: string, at: Date): string {
  const tz = timezoneOf(code);
  return tz ? localParts(at, tz).iso : at.toISOString().slice(0, 10);
}

export function effectivePrices(args: {
  symbols: readonly string[];
  manual: readonly PriceEntry[];
  txs: readonly Pick<Tx, "symbol" | "op" | "price" | "currency" | "ts" | "date">[];
  market: MarketInputs | null;
  now: Date;
}): Map<string, LivePrice> {
  const manual = new Map(args.manual.map((p) => [p.symbol, p]));
  const csv = args.market?.enabled ? lastTradePrices(args.txs) : new Map<string, { price: string; date: string }>();
  const out = new Map<string, LivePrice>();
  for (const symbol of args.symbols) {
    const m = args.market;
    const code = m?.enabled ? (m.codes.get(symbol) ?? null) : null;
    const q = code ? m!.quotes.get(code) : undefined;
    if (m && q) {
      const conv = toEur(q.price, q.currency, m.rates);
      const prev = q.previousClose ? toEur(q.previousClose, q.currency, m.rates) : null;
      if (conv) {
        const { status, sessionDay } = statusOf(q, args.now);
        out.set(symbol, {
          symbol,
          priceEur: perShare(conv.eur),
          source: q.kind,
          status,
          at: q.at,
          code: q.code,
          currency: q.currency,
          nativePrice: q.price,
          rate: conv.rate,
          prevCloseEur: prev ? perShare(prev.eur) : null,
          sessionDay,
        });
        continue;
      }
    }
    const pe = manual.get(symbol);
    if (pe) {
      out.set(symbol, {
        symbol,
        priceEur: pe.price,
        source: "manual",
        status: "manual",
        at: pe.updatedAt,
        code: null,
        currency: "EUR",
        nativePrice: pe.price,
        rate: null,
        prevCloseEur: null,
        sessionDay: null,
      });
      continue;
    }
    const c = csv.get(symbol);
    if (c) {
      out.set(symbol, {
        symbol,
        priceEur: c.price,
        source: "csv",
        status: "fallback",
        at: `${c.date}T00:00:00.000Z`,
        code: null,
        currency: "EUR",
        nativePrice: c.price,
        rate: null,
        prevCloseEur: null,
        sessionDay: null,
      });
    }
  }
  return out;
}

/** Para portfolioView y el simulador: el precio efectivo en el formato de siempre. */
export const asPriceEntries = (live: ReadonlyMap<string, LivePrice>): PriceEntry[] =>
  [...live.values()].map((l) => ({ symbol: l.symbol, price: l.priceEur, updatedAt: l.at }));

export interface DayChange {
  eur: Big; // en euros, céntimos exactos
  pct: number | null;
  today: boolean; // la sesión es la de hoy (si no, la última que hubo)
}

/**
 * Variación del día de cada posición con precio automático, y el total. Si alguna bolsa ya ha negociado hoy, el
 * total es el de hoy (solo esas posiciones: las demás aún no se han movido hoy); si no, el de la última sesión.
 */
export function dayChanges(
  positions: readonly { symbol: string; shares: Big }[],
  live: ReadonlyMap<string, LivePrice>,
  now: Date,
): { bySymbol: Map<string, DayChange>; total: Big | null; totalPct: number | null; anyToday: boolean } {
  const bySymbol = new Map<string, DayChange>();
  const sums = { all: { total: ZERO, base: ZERO, n: 0 }, today: { total: ZERO, base: ZERO, n: 0 } };
  for (const p of positions) {
    const l = live.get(p.symbol);
    if (!l || !l.prevCloseEur || (l.source !== "live" && l.source !== "nav")) continue;
    const prev = big(l.prevCloseEur);
    if (!prev.gt(0)) continue;
    const eur = p.shares.times(big(l.priceEur).minus(prev)).round(2);
    const base = p.shares.times(prev).round(2);
    const today = !!l.code && l.sessionDay === (l.source === "nav" ? now.toISOString().slice(0, 10) : dayAt(l.code, now));
    bySymbol.set(p.symbol, { eur, pct: Number(big(l.priceEur).minus(prev).div(prev).toFixed(8)), today });
    for (const k of today ? (["all", "today"] as const) : (["all"] as const)) {
      sums[k].total = sums[k].total.plus(eur);
      sums[k].base = sums[k].base.plus(base);
      sums[k].n++;
    }
  }
  const anyToday = sums.today.n > 0;
  const s = anyToday ? sums.today : sums.all;
  return {
    bySymbol,
    total: s.n ? s.total : null,
    totalPct: s.n && s.base.gt(0) ? Number(s.total.div(s.base).toFixed(8)) : null,
    anyToday,
  };
}
