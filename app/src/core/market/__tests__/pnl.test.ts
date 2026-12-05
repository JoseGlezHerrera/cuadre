/**
 * Ganancia o pérdida con precios automáticos: decimales exactos de punta a punta (acciones fraccionadas de un
 * plan de inversión, cambio de divisa con división infinita y suma de muchas posiciones), sin float.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importRows } from "../../data";
import { parseTrCsv } from "../../import/tr";
import { Big } from "../../money";
import { portfolioView } from "../../reports";
import { emptyData } from "../../types";
import { asPriceEntries, dayChanges, effectivePrices, type MarketInputs } from "../valuation";
import type { FxRate, Quote } from "../types";

const NOW = new Date("2026-06-01T10:00:00Z");
const SAMPLE = readFileSync(join(__dirname, "..", "..", "__tests__", "fixtures", "sample.csv"), "utf8");
const HEADER = SAMPLE.split("\n")[0];
const COLS = HEADER.split(",").map((c) => c.replace(/"/g, ""));

/** Fila del CSV de Trade Republic con los campos que importan aquí. */
function row(over: Record<string, string>): string {
  const base: Record<string, string> = { account_type: "DEFAULT", category: "TRADING", type: "BUY", asset_class: "FUND", currency: "EUR", ...over };
  return COLS.map((c) => `"${base[c] ?? ""}"`).join(",");
}

const quote = (code: string, price: string, over: Partial<Quote> = {}): Quote => ({
  code,
  price,
  previousClose: null,
  currency: "EUR",
  at: "2026-06-01T09:40:00.000Z",
  fetchedAt: "2026-06-01T09:59:00.000Z",
  kind: "live",
  ...over,
});
const USD: FxRate = { currency: "USD", perEur: "1.1647", date: "2026-05-29", fetchedAt: "2026-06-01T09:00:00.000Z" };

function view(csv: string, codes: [string, string][], quotes: Quote[]) {
  const txs = importRows(emptyData(), parseTrCsv(csv).rows).data.transactions;
  const market: MarketInputs = {
    enabled: true,
    codes: new Map(codes),
    quotes: new Map(quotes.map((q) => [q.code, q])),
    rates: new Map([["USD", USD]]),
  };
  const symbols = [...new Set(txs.map((t) => t.symbol).filter((s): s is string => !!s))];
  const live = effectivePrices({ symbols, manual: [], txs, market, now: NOW });
  return { live, view: portfolioView(txs, asPriceEntries(live), NOW), txs };
}

describe("G/P con precios automáticos", () => {
  it("cartera de ejemplo: euros y dólares al cambio del BCE, al céntimo", () => {
    const { view: v } = view(SAMPLE, [["US0000000001", "ACM.F"], ["US0000000002", "NUEV.US"]], [
      quote("ACM.F", "40.5"),
      quote("NUEV.US", "61.25", { currency: "USD" }),
    ]);
    const acme = v.positions.find((p) => p.symbol === "US0000000001")!;
    const nueva = v.positions.find((p) => p.symbol === "US0000000002")!;
    expect(acme.value).toBe(202.5); // 5 × 40,50
    // 61,25 / 1,1647 = 52,58864935176…, × 2 = 105,1772987… → 105,18
    expect(nueva.value).toBe(105.18);
    expect(nueva.pnl).toBe(-47.14);
    expect(v.totalValue).toBe(307.68);
    expect(v.pnl).toBe(54.86);
  });

  it("plan de inversión con acciones fraccionadas: el valor no arrastra errores de float", () => {
    // 12 compras de 0,1 acciones (0,1 en binario no es exacto) a 25 € cada una: 1,2 acciones, 30 € de coste
    const buys = Array.from({ length: 12 }, (_, i) => {
      const d = `2025-${String(i + 1).padStart(2, "0")}-02`;
      return row({ datetime: `${d}T10:00:00.000Z`, date: d, name: "ETF MUNDO", symbol: "IE00BK5BQT80", shares: "0.1", price: "25", amount: "-2.50", transaction_id: `p-${i}` });
    });
    const { view: v, live } = view([HEADER, ...buys].join("\n"), [["IE00BK5BQT80", "VWCE.XETRA"]], [quote("VWCE.XETRA", "33.33", { previousClose: "33.03" })]);
    const p = v.positions[0];
    expect(p.shares).toBe("1.2");
    expect(p.value).toBe(40); // 1,2 × 33,33 = 39,996 → 40,00
    expect(p.pnl).toBe(10);
    // Variación del día: 1,2 × (33,33 − 33,03) = 0,36 € exactos (en float: 0,35999999999999943)
    const d = dayChanges([{ symbol: "IE00BK5BQT80", shares: new Big(p.shares) }], live, NOW);
    expect(d.total?.toFixed(2)).toBe("0.36");
    expect(d.bySymbol.get("IE00BK5BQT80")?.eur.toString()).toBe("0.36");
  });

  it("muchas posiciones: el total es la suma exacta de los céntimos de cada una", () => {
    const rows = Array.from({ length: 50 }, (_, i) => {
      const isin = `DE00000000${String(i).padStart(2, "0")}`;
      return row({
        datetime: "2026-01-05T10:00:00.000Z",
        date: "2026-01-05",
        name: `VALOR ${i}`,
        symbol: isin,
        shares: "3",
        price: "0.1",
        amount: "-0.30",
        asset_class: "STOCK",
        transaction_id: `m-${i}`,
      });
    });
    const csv = [HEADER, ...rows].join("\n");
    const txs = importRows(emptyData(), parseTrCsv(csv).rows).data.transactions;
    const symbols = [...new Set(txs.map((t) => t.symbol!))];
    const { view: v } = view(
      csv,
      symbols.map((s, i) => [s, `V${i}.XETRA`]),
      symbols.map((_, i) => quote(`V${i}.XETRA`, "0.1")),
    );
    // 50 × (3 × 0,10) = 15,00 € exactos (sumando floats: 15,000000000000005)
    expect(v.positions).toHaveLength(50);
    expect(v.totalValue).toBe(15);
    expect(v.pnl).toBe(0);
  });
});
