import { describe, expect, it } from "vitest";
import { Big } from "../../money";
import type { Tx } from "../../types";
import { emptyCache, readCache, serializeCache } from "../cache";
import { autoIntervalMs, cooldownAfter, coolingDown, dueListings } from "../refresh";
import { readMarketSettings } from "../settings";
import type { AccountInfo, FxRate, Quote } from "../types";
import { dayChanges, effectivePrices, lastTradePrices, type MarketInputs } from "../valuation";

const NOW = new Date("2026-12-04T15:00:00Z"); // viernes: NY abierta (10:00), Berlín 16:00
const iso = (d: Date) => d.toISOString();
const ago = (min: number) => iso(new Date(NOW.getTime() - min * 60_000));

const q = (code: string, price: string, over: Partial<Quote> = {}): Quote => ({
  code,
  price,
  previousClose: null,
  currency: "EUR",
  at: ago(20),
  fetchedAt: ago(1),
  kind: "live",
  ...over,
});
const USD: FxRate = { currency: "USD", perEur: "1.25", date: "2026-12-04", fetchedAt: iso(NOW) };

function market(codes: [string, string | null][], quotes: Quote[], rates: FxRate[] = [USD]): MarketInputs {
  return {
    enabled: true,
    codes: new Map(codes),
    quotes: new Map(quotes.map((x) => [x.code, x])),
    rates: new Map(rates.map((r) => [r.currency, r])),
  };
}

const trade = (symbol: string, price: string, ts: string, op: "buy" | "sell" = "buy", currency = "EUR") =>
  ({ symbol, op, price, currency, ts, date: ts.slice(0, 10) }) as Pick<Tx, "symbol" | "op" | "price" | "currency" | "ts" | "date">;

describe("precio efectivo de cada valor", () => {
  const txs = [trade("US0000000001", "30", "2026-01-03T10:00:00Z"), trade("US0000000001", "35.5", "2026-05-03T10:00:00Z", "sell"), trade("GB0000000003", "2", "2026-02-01T10:00:00Z", "buy", "GBP")];

  it("automático en euros si lo hay, con su estado y sin redondear", () => {
    const live = effectivePrices({
      symbols: ["US0000000001"],
      manual: [],
      txs,
      market: market([["US0000000001", "ACME.F"]], [q("ACME.F", "40.123456789", { previousClose: "39" })]),
      now: NOW,
    });
    expect(live.get("US0000000001")).toMatchObject({ priceEur: "40.123456789", source: "live", status: "fresh", code: "ACME.F", rate: null, prevCloseEur: "39" });
  });

  it("en otra moneda: convertido con el cambio del BCE, que queda a la vista", () => {
    const live = effectivePrices({
      symbols: ["US0000000001"],
      manual: [],
      txs,
      market: market([["US0000000001", "ACME.US"]], [q("ACME.US", "50", { currency: "USD", previousClose: "45" })]),
      now: NOW,
    });
    const l = live.get("US0000000001")!;
    expect(l.priceEur).toBe("40");
    expect(l.prevCloseEur).toBe("36");
    expect(l.rate).toEqual(USD);
    expect(l.nativePrice).toBe("50");
  });

  it("sin cambio para su moneda no hay precio automático: se cae al manual o al del CSV (nunca uno inventado)", () => {
    const m = market([["US0000000001", "ACME.US"]], [q("ACME.US", "50", { currency: "USD" })], []);
    expect(effectivePrices({ symbols: ["US0000000001"], manual: [], txs, market: m, now: NOW }).get("US0000000001")).toMatchObject({
      source: "csv",
      status: "fallback",
      priceEur: "35.5",
    });
    const manual = [{ symbol: "US0000000001", price: "41", updatedAt: ago(60) }];
    expect(effectivePrices({ symbols: ["US0000000001"], manual, txs, market: m, now: NOW }).get("US0000000001")).toMatchObject({
      source: "manual",
      priceEur: "41",
    });
  });

  it("sin cotización automática (no encontrado o desactivado): último precio de tus operaciones en euros", () => {
    const live = effectivePrices({ symbols: ["US0000000001", "GB0000000003", "XX0000000011"], manual: [], txs, market: market([], []), now: NOW });
    expect(live.get("US0000000001")).toMatchObject({ source: "csv", priceEur: "35.5", at: "2026-05-03T00:00:00.000Z" });
    // Operación en libras: no se usa como precio en euros
    expect(live.has("GB0000000003")).toBe(false);
    expect(live.has("XX0000000011")).toBe(false);
  });

  it("apagadas: como siempre, solo el precio que pusiste a mano", () => {
    const manual = [{ symbol: "US0000000001", price: "41", updatedAt: ago(60) }];
    const off = effectivePrices({ symbols: ["US0000000001", "US0000000002"], manual, txs, market: null, now: NOW });
    expect(off.get("US0000000001")).toMatchObject({ source: "manual" });
    expect(off.has("US0000000002")).toBe(false);
    const disabled = { ...market([["US0000000001", "ACME.F"]], [q("ACME.F", "40")]), enabled: false };
    expect(effectivePrices({ symbols: ["US0000000001"], manual, txs, market: disabled, now: NOW }).get("US0000000001")?.source).toBe("manual");
  });

  it("estados: cerrado, desactualizado, valor liquidativo", () => {
    const night = new Date("2026-12-05T02:00:00Z");
    const m = market(
      [
        ["A", "A.US"],
        ["B", "B.F"],
        ["C", "C.EUFUND"],
      ],
      [
        q("A.US", "10", { at: "2026-12-04T21:00:00Z", fetchedAt: "2026-12-04T21:30:00Z" }),
        q("B.F", "10", { fetchedAt: "2026-12-03T10:00:00Z" }),
        q("C.EUFUND", "16.7", { kind: "nav", at: "2026-12-03T00:00:00.000Z", fetchedAt: "2026-12-04T20:00:00Z" }),
      ],
    );
    const live = effectivePrices({ symbols: ["A", "B", "C"], manual: [], txs: [], market: m, now: night });
    expect(live.get("A")?.status).toBe("closed");
    expect(live.get("B")?.status).toBe("stale");
    expect(live.get("C")?.status).toBe("nav");
    // Abierto pero el precio tiene horas: algo pasa (festivo, sin negociación)
    const stuck = effectivePrices({ symbols: ["A"], manual: [], txs: [], market: market([["A", "A.US"]], [q("A.US", "10", { at: ago(240) })]), now: NOW });
    expect(stuck.get("A")?.status).toBe("stale");
  });

  it("último precio del CSV: la operación más reciente con precio, compra o venta", () => {
    expect(lastTradePrices(txs).get("US0000000001")).toEqual({ price: "35.5", date: "2026-05-03" });
  });
});

describe("variación del día", () => {
  it("céntimos exactos por posición y en total, y si es la sesión de hoy", () => {
    const m = market(
      [
        ["A", "A.F"],
        ["B", "B.US"],
      ],
      [q("A.F", "10.1", { previousClose: "10" }), q("B.US", "50", { currency: "USD", previousClose: "51.25", at: "2026-12-03T20:00:00Z", fetchedAt: ago(5) })],
    );
    const live = effectivePrices({ symbols: ["A", "B"], manual: [], txs: [], market: m, now: NOW });
    const d = dayChanges(
      [
        { symbol: "A", shares: new Big("3") },
        { symbol: "B", shares: new Big("0.5") },
      ],
      live,
      NOW,
    );
    expect(d.bySymbol.get("A")?.eur.toFixed(2)).toBe("0.30");
    expect(d.bySymbol.get("A")?.today).toBe(true);
    // B: (40 − 41) × 0,5 = −0,50 € de la sesión anterior
    expect(d.bySymbol.get("B")?.eur.toFixed(2)).toBe("-0.50");
    expect(d.bySymbol.get("B")?.today).toBe(false);
    // Total de hoy: solo lo que ha negociado hoy (B aún no se ha movido hoy)
    expect(d.anyToday).toBe(true);
    expect(d.total?.toFixed(2)).toBe("0.30");
    expect(d.totalPct).toBeCloseTo(0.3 / 30, 8);
    // Sin nada de hoy: el de la última sesión de cada uno
    const old = dayChanges([{ symbol: "B", shares: new Big("0.5") }], live, NOW);
    expect(old.anyToday).toBe(false);
    expect(old.total?.toFixed(2)).toBe("-0.50");
    expect(old.totalPct).toBeCloseTo(-0.5 / 20.5, 8);
  });

  it("sin cierre anterior o con precio manual no hay variación del día", () => {
    const live = effectivePrices({ symbols: ["A"], manual: [{ symbol: "A", price: "10", updatedAt: ago(1) }], txs: [], market: null, now: NOW });
    expect(dayChanges([{ symbol: "A", shares: new Big(1) }], live, NOW).total).toBeNull();
  });
});

describe("cuándo pedir precios", () => {
  const paid: AccountInfo = { dailyLimit: 100_000, used: 0, usedDate: "2026-12-04", plan: "paid" };
  const free: AccountInfo = { dailyLimit: 20, used: 0, usedDate: "2026-12-04", plan: "free" };
  const listings = [
    { code: "A.US", type: "stock" as const },
    { code: "B.US", type: "stock" as const },
    { code: "F.EUFUND", type: "fund" as const },
  ];

  it("lo que no tiene precio se pide siempre", () => {
    expect(dueListings({ now: NOW, listings, quotes: new Map(), force: false, account: paid, remaining: null }).due).toHaveLength(3);
  });

  it("abierto: cada 15 min con plan de pago, cada hora con el gratis; «Actualizar» a partir de 1 min", () => {
    const quotes = new Map([
      ["A.US", q("A.US", "1", { fetchedAt: ago(20) })],
      ["B.US", q("B.US", "1", { fetchedAt: ago(5) })],
    ]);
    const only = listings.slice(0, 2);
    expect(dueListings({ now: NOW, listings: only, quotes, force: false, account: paid, remaining: null }).due.map((l) => l.code)).toEqual(["A.US"]);
    expect(dueListings({ now: NOW, listings: only, quotes, force: false, account: free, remaining: null }).due).toEqual([]);
    expect(dueListings({ now: NOW, listings: only, quotes, force: true, account: free, remaining: null }).due).toHaveLength(2);
  });

  it("cerrado: si ya se pidió después del cierre, ni con «Actualizar»", () => {
    const sat = new Date("2026-12-05T12:00:00Z");
    const after = new Map([["A.US", q("A.US", "1", { fetchedAt: "2026-12-04T21:10:00Z" })]]);
    const before = new Map([["A.US", q("A.US", "1", { fetchedAt: "2026-12-04T20:50:00Z" })]]);
    const one = [listings[0]];
    expect(dueListings({ now: sat, listings: one, quotes: after, force: true, account: paid, remaining: null }).due).toEqual([]);
    expect(dueListings({ now: sat, listings: one, quotes: before, force: false, account: paid, remaining: null }).due).toHaveLength(1);
  });

  it("fondos: una vez al día; si ya está el de hoy, no", () => {
    const stale = new Map([["F.EUFUND", q("F.EUFUND", "1", { kind: "nav", at: "2026-12-02T00:00:00.000Z", fetchedAt: ago(7 * 60) })]]);
    const fresh = new Map([["F.EUFUND", q("F.EUFUND", "1", { kind: "nav", at: "2026-12-02T00:00:00.000Z", fetchedAt: ago(60) })]]);
    const today = new Map([["F.EUFUND", q("F.EUFUND", "1", { kind: "nav", at: "2026-12-04T00:00:00.000Z", fetchedAt: ago(7 * 60) })]]);
    const one = [listings[2]];
    expect(dueListings({ now: NOW, listings: one, quotes: stale, force: false, account: paid, remaining: null }).due).toHaveLength(1);
    expect(dueListings({ now: NOW, listings: one, quotes: fresh, force: false, account: paid, remaining: null }).due).toEqual([]);
    expect(dueListings({ now: NOW, listings: one, quotes: today, force: true, account: paid, remaining: null }).due).toEqual([]);
  });

  it("con poca cuota: primero lo que no tiene precio, luego lo más viejo", () => {
    const quotes = new Map([
      ["A.US", q("A.US", "1", { fetchedAt: ago(300) })],
      ["B.US", q("B.US", "1", { fetchedAt: ago(100) })],
    ]);
    const all = [...listings.slice(0, 2), { code: "C.US", type: "stock" as const }];
    const r = dueListings({ now: NOW, listings: all, quotes, force: true, account: free, remaining: 2 });
    expect(r.due.map((l) => l.code)).toEqual(["C.US", "A.US"]);
    expect(r.overBudget).toBe(1);
    expect(dueListings({ now: NOW, listings: all, quotes, force: true, account: free, remaining: 0 }).due).toEqual([]);
  });

  it("refresco periódico solo con planes grandes", () => {
    expect(autoIntervalMs(paid)).toBe(15 * 60_000);
    expect(autoIntervalMs(null)).toBe(15 * 60_000);
    expect(autoIntervalMs(free)).toBeNull();
  });

  it("pausas tras errores: cuota hasta medianoche GMT, 429 con espera creciente, clave mala hasta cambiarla", () => {
    const quota = cooldownAfter("quota", NOW, null)!;
    expect(quota.until).toBe("2026-12-05T00:01:00.000Z");
    const r1 = cooldownAfter("rate-limit", NOW, null)!;
    const r2 = cooldownAfter("rate-limit", NOW, r1)!;
    expect(Date.parse(r2.until!) - NOW.getTime()).toBe(2 * 60_000);
    let r = r2;
    for (let i = 0; i < 10; i++) r = cooldownAfter("rate-limit", NOW, r)!;
    expect(Date.parse(r.until!) - NOW.getTime()).toBe(30 * 60_000);
    const key = cooldownAfter("unauthorized", NOW, null)!;
    expect(key.until).toBeNull();
    expect(coolingDown(key, new Date("2030-01-01"))).toBe(true);
    expect(coolingDown(quota, new Date("2026-12-05T00:02:00Z"))).toBe(false);
    expect(cooldownAfter("not-found", NOW, null)).toBeNull();
  });
});

describe("caché y ajustes guardados", () => {
  it("ida y vuelta; lo dañado o malicioso se descarta sin romper", () => {
    const c = {
      ...emptyCache(),
      resolved: [{ isin: "US0000000001", listings: [{ code: "A.US", name: "A", exchange: "US", currency: "USD", type: "stock" as const, isin: null, country: "" }], resolvedAt: iso(NOW) }],
      quotes: [q("A.US", "10")],
      rates: [USD],
      account: { dailyLimit: 20, used: 3, usedDate: "2026-12-04", plan: "free" as const },
      usage: { day: "2026-12-04", calls: 3 },
    };
    expect(readCache(serializeCache(c))).toEqual(c);
    const evil = JSON.stringify({
      version: 1,
      resolved: [{ isin: "<img src=x>", listings: [], resolvedAt: iso(NOW) }, { isin: "US0000000001", listings: [{ code: "../../etc", currency: "USD", type: "stock" }], resolvedAt: "ayer" }],
      quotes: [{ code: "A.US", price: "-1", currency: "USD", at: iso(NOW), fetchedAt: iso(NOW), kind: "live" }, { code: "B.US", price: "1e9999" }],
      rates: [{ currency: "usd", perEur: "1", date: "2026-12-04", fetchedAt: iso(NOW) }],
      account: { dailyLimit: "mucho" },
      usage: { day: "hoy", calls: -1 },
      cooldown: { kind: "hack", until: null },
      lastError: { kind: "quota", message: "x".repeat(10_000), at: iso(NOW) },
    });
    const r = readCache(evil);
    expect(r.resolved).toEqual([]);
    expect(r.quotes).toEqual([]);
    expect(r.rates).toEqual([]);
    expect(r.account).toBeNull();
    expect(r.usage).toEqual({ day: "", calls: 0 });
    expect(r.cooldown).toBeNull();
    expect(r.lastError?.message.length).toBeLessThanOrEqual(300);
    for (const s of ["", "null", "[]", '{"version":2}', "{"]) expect(readCache(s)).toEqual(emptyCache());
  });

  it("una copia no puede encender las cotizaciones sin el consentimiento", () => {
    expect(readMarketSettings({ enabled: true, consentAt: null }).enabled).toBe(false);
    expect(readMarketSettings({ enabled: true, consentAt: iso(NOW) }).enabled).toBe(true);
    expect(readMarketSettings(undefined)).toEqual({ enabled: false, consentAt: null, overrides: [], watchlist: [] });
    const s = readMarketSettings({
      enabled: false,
      consentAt: null,
      overrides: [
        { isin: "US0000000001", code: "A.F", currency: "EUR", name: "A", updatedAt: iso(NOW) },
        { isin: "US0000000001", code: "B.F", currency: "EUR", name: "B", updatedAt: iso(NOW) },
        { isin: "US0000000002", code: null, currency: null, name: "", updatedAt: iso(NOW) },
        { isin: "US0000000003", code: "A.F", currency: null, name: "", updatedAt: iso(NOW) },
        { isin: "nope", code: "A.F", currency: "EUR", name: "", updatedAt: iso(NOW) },
      ],
    });
    expect(s.overrides.map((o) => [o.isin, o.code])).toEqual([
      ["US0000000001", "A.F"],
      ["US0000000002", null],
    ]);
  });
});
