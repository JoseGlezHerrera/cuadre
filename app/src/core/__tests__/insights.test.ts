import { describe, expect, it } from "vitest";
import { hasDemo, importRows, loadDemo, removeDemo, setSellFee } from "../data";
import { DEMO_OWN_IBAN, demoTransactions } from "../demo";
import { harvestIdeas } from "../simulate";
import { monthInsights, monthlySeries, monthSummary, portfolioView, taxReport } from "../reports";
import { emptyData } from "../types";

const TODAY = new Date("2026-12-02T12:00:00Z");

describe("datos de ejemplo", () => {
  const demo = loadDemo(emptyData(), TODAY);
  it("son deterministas y no tienen fechas futuras", () => {
    const a = demoTransactions(TODAY);
    const b = demoTransactions(TODAY);
    expect(a).toEqual(b);
    expect(a.every((t) => t.date <= "2026-12-02")).toBe(true);
    expect(new Set(a.map((t) => t.id)).size).toBe(a.length);
  });
  it("se clasifican sin tipos desconocidos y con la cuenta propia marcada", () => {
    const rows = demoTransactions(TODAY);
    expect(rows.filter((t) => t.op === "other")).toEqual([]);
    const r = importRows({ ...emptyData(), settings: { ...emptyData().settings, ownIbans: [DEMO_OWN_IBAN] } }, rows);
    const own = r.data.transactions.filter((t) => t.counterpartyIban === DEMO_OWN_IBAN);
    expect(own.every((t) => t.kind === "interno")).toBe(true);
  });
  it("tienen cartera con precios, una venta con ganancia y una posición en pérdidas", () => {
    const v = portfolioView(demo.transactions, demo.prices, TODAY);
    expect(v.positions).toHaveLength(3);
    expect(v.totalValue).not.toBeNull();
    expect(v.realized).toBeCloseTo(50.6); // 4 × 55 − 1 − 4/10 × 421
    const ideas = harvestIdeas(demo.transactions, new Map(demo.prices.map((p) => [p.symbol, p.price])), {
      fee: "1",
      date: "2026-12-02",
    });
    expect(ideas.map((i) => i.name)).toEqual(["TECNOLOGICA DEMO"]);
    const t = taxReport(demo.transactions, 2026);
    expect(t.gains).toBeCloseTo(50.6);
    expect(t.dividends).toBe(12.4);
  });
  it("se quitan sin dejar rastro", () => {
    const back = removeDemo(setSellFee(demo, "2"));
    expect(hasDemo(back)).toBe(false);
    expect(back.transactions).toEqual([]);
    expect(back.prices).toEqual([]);
    expect(back.settings.ownIbans).toEqual([]);
    expect(back.settings.sellFee).toBe("2"); // los ajustes del usuario se conservan
  });
});

describe("series e insights", () => {
  const demo = loadDemo(emptyData(), TODAY);
  it("serie de 6 meses con meses vacíos incluidos", () => {
    const s = monthlySeries(demo.transactions, "2026-12", 6);
    expect(s.map((p) => p.month)).toEqual(["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
    const nov = monthSummary(demo.transactions, "2026-11");
    expect(s[4].spend).toBe(nov.spend);
    expect(s[4].income).toBe(nov.income);
    expect(monthlySeries([], "2026-01", 3).map((p) => p.month)).toEqual(["2025-11", "2025-12", "2026-01"]);
  });
  it("insights de un mes cerrado: desviaciones, tasa de ahorro y como mucho 3", () => {
    const ins = monthInsights(demo.transactions, "2026-11", TODAY);
    expect(ins.map((i) => i.kind)).toEqual(["category-up", "category-up", "savings-rate"]);
    expect(ins[0]).toMatchObject({ category: "Restauración" });
    const sept = monthInsights(demo.transactions, "2026-09", TODAY);
    expect(sept.find((i) => i.kind === "biggest")).toMatchObject({ merchant: "INMOBILIARIA ATLANTICO SL", amount: 650 });
  });
  it("en el mes en curso no dice «has gastado menos» (aún no ha terminado)", () => {
    const ins = monthInsights(demo.transactions, "2026-12", TODAY);
    expect(ins.some((i) => i.kind === "category-down")).toBe(false);
  });
  it("sin datos no inventa nada", () => {
    expect(monthInsights([], "2026-11")).toEqual([]);
  });
});
