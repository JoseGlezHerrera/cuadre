import { describe, expect, it } from "vitest";
import { importRows } from "../../data";
import { createPlan, dueRuns, manualBuyTx, reconcile, removeEstimate } from "../../plans/plans";
import { emptyData, type RawTx } from "../../types";
import { parseIntraday, parseSearch } from "../eodhd";
import { downsample, groupResults, normalizeQuery, searchKey, sliceRange } from "../search";
import { addWatch, readMarketSettings, removeWatch } from "../settings";

describe("buscador: lo que se envía", () => {
  it("solo letras, números, espacios y . & ' - (lo mismo que acepta el plugin), sin sobrantes", () => {
    expect(normalizeQuery("  NVIDIA   corp ")).toBe("NVIDIA corp");
    expect(normalizeQuery("S&P 500")).toBe("S&P 500");
    expect(normalizeQuery("Nestlé")).toBe("Nestlé");
    expect(normalizeQuery("Nestlé")).toBe("Nestlé"); // acento suelto → compuesto
    expect(normalizeQuery("<script>alert(1)</script>")).toBe("script alert 1 script");
    expect(normalizeQuery("a/../../user?api_token=1")).toBe("a .. .. user api token 1");
    expect(normalizeQuery("x".repeat(60))).toHaveLength(40);
    expect(normalizeQuery("😀💸")).toBe("");
  });

  it("la misma búsqueda con otras mayúsculas o acentos sale de la caché", () => {
    expect(searchKey("Nestlé SA")).toBe(searchKey("nestle sa"));
    expect(searchKey(" APPLE ")).toBe("apple");
  });
});

describe("buscador: resultados", () => {
  const raw = JSON.stringify([
    { Code: "NVDA", Exchange: "US", Name: "NVIDIA Corporation", Type: "Common Stock", Currency: "USD", ISIN: "US67066G1040" },
    { Code: "NVD", Exchange: "F", Name: "NVIDIA Corporation", Type: "Common Stock", Currency: "EUR", ISIN: "US67066G1040" },
    { Code: "NVD", Exchange: "XETRA", Name: "NVIDIA Corporation", Type: "Common Stock", Currency: "EUR", ISIN: "US67066G1040" },
    { Code: "NVDL", Exchange: "US", Name: "GraniteShares 2x Long NVDA <b>ETF</b>", Type: "ETF", Currency: "USD", ISIN: "US38747R8271" },
    { Code: "GSPC", Exchange: "INDX", Name: "S&P 500 Index", Type: "INDEX", Currency: "USD", ISIN: null },
    { Code: "../x", Exchange: "US", Name: "malo", Type: "Common Stock", Currency: "USD" },
  ]);

  it("un resultado por valor, con el listado preferido (en euros para un valor de EE. UU.: Fráncfort)", () => {
    const g = groupResults(parseSearch(raw), "nvidia");
    expect(g.map((l) => l.code)).toEqual(["NVD.F", "NVDL.US", "GSPC.INDX"]);
    expect(g[1].name).toBe("GraniteShares 2x Long NVDA <b>ETF</b>"); // texto tal cual: la interfaz lo escapa
  });

  it("lo que coincide exactamente con lo escrito va primero", () => {
    expect(groupResults(parseSearch(raw), "gspc")[0].code).toBe("GSPC.INDX");
  });

  it("tramos de la gráfica y como mucho 360 puntos, conservando primero, último, mínimos y máximos", () => {
    const bars = Array.from({ length: 2000 }, (_, i) => ({ date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), close: String(100 + Math.sin(i / 10) * 20 + (i === 1234 ? 500 : 0)) }));
    // La serie acaba el 22 de junio de 2025; «1S» desde el 16 (hoy, 23, menos 7 días)
    expect(sliceRange(bars, "1S", "2025-06-23").map((b) => b.date)).toEqual(["2025-06-16", "2025-06-17", "2025-06-18", "2025-06-19", "2025-06-20", "2025-06-21", "2025-06-22"]);
    expect(sliceRange(bars, "MAX", "2025-06-23")).toHaveLength(2000);
    const d = downsample(bars);
    expect(d.length).toBeLessThanOrEqual(362);
    expect(d[0]).toBe(bars[0]);
    expect(d[d.length - 1]).toBe(bars[bars.length - 1]);
    expect(d).toContain(bars[1234]); // el pico no se pierde
  });

  it("intradía: instantes de la ventana pedida y precios válidos; lo demás se descarta", () => {
    const from = 1_780_200_000;
    const to = from + 36 * 3600;
    const pts = parseIntraday(
      JSON.stringify([
        { timestamp: from + 300, close: 10.5 },
        { timestamp: from + 600, close: "NaN" },
        { timestamp: from + 900, close: -1 },
        { timestamp: 1, close: 10 },
        { timestamp: from + 1200, close: "<img src=x>" },
        { timestamp: from + 1500, close: 11 },
        "basura",
      ]),
      from,
      to,
    );
    expect(pts).toEqual([
      { t: from + 300, close: "10.5" },
      { t: from + 1500, close: "11" },
    ]);
    expect(() => parseIntraday("<html>", from, to)).toThrow();
    expect(() => parseIntraday('{"a":1}', from, to)).toThrow();
  });
});

describe("lista de seguimiento", () => {
  const NOW = new Date("2026-12-04T10:00:00Z");
  const nvda = { code: "NVD.F", name: "NVIDIA", isin: "US67066G1040", currency: "EUR", type: "stock" as const };

  it("seguir y dejar de seguir; sin repetidos; va en la copia y se valida al leerla", () => {
    let d = addWatch(emptyData(), nvda, NOW);
    d = addWatch(d, nvda, NOW);
    expect(d.settings.market.watchlist.map((w) => w.code)).toEqual(["NVD.F"]);
    d = addWatch(d, { code: "GSPC.INDX", name: "S&P 500", isin: null, currency: "USD", type: "index" }, NOW);
    const back = readMarketSettings(JSON.parse(JSON.stringify(d.settings.market)));
    expect(back.watchlist).toEqual(d.settings.market.watchlist);
    expect(removeWatch(d, "NVD.F").settings.market.watchlist.map((w) => w.code)).toEqual(["GSPC.INDX"]);
    expect(() => addWatch(d, { ...nvda, code: "../user" }, NOW)).toThrow();
    const bad = readMarketSettings({ watchlist: [{ ...nvda, code: "<script>" }, { ...nvda, addedAt: "ayer" }, { ...nvda, isin: "XX0000000001", addedAt: NOW.toISOString() }, "x"] });
    expect(bad.watchlist).toEqual([{ ...nvda, isin: null, addedAt: NOW.toISOString() }]);
  });
});

describe("apuntar una compra desde el buscador", () => {
  const ISIN = "US67066G1040";
  const real = (id: string, date: string, amount: string): RawTx => ({
    id,
    source: "tr",
    account: "Trade Republic",
    ts: `${date}T09:00:00.000Z`,
    date,
    op: "buy",
    recurring: false,
    sourceType: "BUY",
    name: "NVIDIA",
    description: "",
    amount,
    fee: "-1",
    tax: null,
    currency: "EUR",
    balance: null,
    symbol: ISIN,
    shares: "0.7",
    price: "141.43",
    assetClass: "STOCK",
    counterpartyName: "",
    counterpartyIban: "",
    mccCode: "",
  });

  it("estimada hasta que llega la real (mismo importe, con o sin comisión), sin duplicar", () => {
    const tx = manualBuyTx(emptyData(), { isin: ISIN, name: "NVIDIA", date: "2026-12-03", amount: "100", price: "141,5" }, "a1b2c3d4e5", "2026-12-04");
    expect(tx).toMatchObject({ id: "manual:a1b2c3d4e5", source: "manual", amount: "-100.00", shares: "0.706714", price: "141.5" });
    let d = importRows(emptyData(), [tx]).data;
    // La real cuesta 99 € + 1 € de comisión: 100 € en total
    d = importRows(d, [real("tr-1", "2026-12-03", "-99.00")]).data;
    const r = reconcile(d, [{ account: "Trade Republic", from: "2026-12-01", to: "2026-12-04" }]);
    expect(r.replaced).toBe(1);
    expect(r.data.transactions.map((t) => t.id)).toEqual(["tr-1"]);
  });

  it("si no está en el archivo, sigue como estimada y se avisa; la puedes quitar", () => {
    const tx = manualBuyTx(emptyData(), { isin: ISIN, name: "NVIDIA", date: "2026-12-03", amount: "100", price: "141.5" }, "a1b2c3d4e5", "2026-12-04");
    const d = importRows(emptyData(), [tx]).data;
    const r = reconcile(d, [{ account: "Trade Republic", from: "2026-12-01", to: "2026-12-04" }]);
    expect(r.manualUnmatched).toEqual(["manual:a1b2c3d4e5"]);
    expect(r.data.transactions).toHaveLength(1);
    expect(removeEstimate(r.data, "manual:a1b2c3d4e5").transactions).toEqual([]);
  });

  it("validación: fecha futura o de hace más de un año, valores sin ISIN real, precios raros", () => {
    const ok = { isin: ISIN, name: "NVIDIA", date: "2026-12-03", amount: "100", price: "141.5" };
    const make = (over: Partial<typeof ok>, id = "a1b2c3d4e5") => () => manualBuyTx(emptyData(), { ...ok, ...over }, id, "2026-12-04");
    expect(make({ date: "2026-12-05" })).toThrow();
    expect(make({ date: "2025-11-01" })).toThrow();
    expect(make({ isin: "XX0000000001" })).toThrow();
    expect(make({ price: "0" })).toThrow();
    expect(make({ price: "1e9" })).toThrow();
    expect(make({ amount: "0.5" })).toThrow();
    expect(make({}, "../../x")).toThrow();
  });

  it("una compra apuntada a mano no cuenta como la de un plan (ni al revés)", () => {
    let d = createPlan(emptyData(), { isin: ISIN, name: "NVIDIA", amount: "100", day: 3, start: "2026-12-01" }, new Date("2026-12-01T10:00:00Z"), "plan-1");
    d = importRows(d, [manualBuyTx(d, { isin: ISIN, name: "NVIDIA", date: "2026-12-03", amount: "100", price: "141.5" }, "a1b2c3d4e5", "2026-12-04")]).data;
    expect(dueRuns(d, "2026-12-04").due.map((r) => r.date)).toEqual(["2026-12-03"]);
  });
});
