import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseTrCsv } from "../import/tr";
import { importRows } from "../data";
import { Big } from "../money";
import { taxReport } from "../reports";
import { SimError, harvestIdeas, priceForNetProfit, simulate } from "../simulate";
import { marginal, savingsBase, savingsTax } from "../tax-es";
import { emptyData } from "../types";
import { emptyMarketSettings } from "../market/types";

const FIXTURE = readFileSync(join(__dirname, "fixtures", "sample.csv"), "utf8");
const OWN = { ownIbans: ["ES0000000000000000000001"], ownNames: [], reviewedAccounts: true, sellFee: "1", importProfiles: [], accountPrefs: [], market: emptyMarketSettings() };
const txs = importRows({ ...emptyData(), settings: OWN }, parseTrCsv(FIXTURE).rows).data.transactions;
const ACME = "US0000000001"; // 5 acc. por 100,50 € (lote del 3 feb)
const NUEVA = "US0000000002"; // 2 acc. por 152,32 € (lote del 9 mar)
const opts = { fee: "1", date: "2026-06-01" };
const eur = (b: Big) => Number(b.round(2).toString());

describe("escala del ahorro", () => {
  it("aplica los tramos de forma progresiva", () => {
    expect(eur(savingsTax(new Big(0)))).toBe(0);
    expect(eur(savingsTax(new Big(-10)))).toBe(0);
    expect(eur(savingsTax(new Big(6000)))).toBe(1140);
    expect(eur(savingsTax(new Big(10000)))).toBe(1980); // 1140 + 4000 × 21 %
    expect(eur(savingsTax(new Big(60000)))).toBe(12680); // 1140 + 9240 + 2300
    expect(eur(savingsTax(new Big(250000)))).toBe(58380); // 44880 + 50000 × 27 %
    expect(eur(savingsTax(new Big(400000)))).toBe(101880); // 71880 + 100000 × 30 %
  });
  it("tipo marginal y distancia al siguiente tramo", () => {
    expect(marginal(new Big(5000))).toEqual({ rate: 0.19, toNext: 1000 });
    expect(marginal(new Big(6000))).toEqual({ rate: 0.21, toNext: 44000 });
    expect(marginal(new Big(500000))).toEqual({ rate: 0.3, toNext: null });
  });
  it("compensa con el límite del 25 % y deja pendiente el resto", () => {
    const a = savingsBase({ rcm: new Big(1000), gains: new Big(-500) });
    expect(eur(a.base)).toBe(750);
    expect(eur(a.pendingLosses)).toBe(250);
    const b = savingsBase({ rcm: new Big(-100), gains: new Big(1000) });
    expect(eur(b.base)).toBe(900);
    const c = savingsBase({ rcm: new Big(-100), gains: new Big(200) });
    expect(eur(c.base)).toBe(150); // 25 % de 200 = 50
    expect(eur(c.pendingRcm)).toBe(50);
    const d = savingsBase({ rcm: new Big(0), gains: new Big(-300) });
    expect(eur(d.base)).toBe(0);
    expect(eur(d.pendingLosses)).toBe(300);
  });
});

describe("Renta: cuota estimada", () => {
  it("intereses 5 € + ganancia 247,50 € → base 252,50 € y cuota 47,98 €", () => {
    const r = taxReport(txs, 2026);
    expect(r.base).toBe(252.5);
    expect(r.tax).toBe(47.98);
    expect(r.withholding).toBe(0.95);
    expect(r.toPay).toBe(47.03);
    expect(r.marginalRate).toBe(0.19);
  });
});

describe("simulador de venta", () => {
  it("venta con ganancia: comisión, FIFO e impuesto marginal sobre lo ya realizado", () => {
    const s = simulate(txs, [{ symbol: ACME, shares: "all", price: "40" }], opts);
    expect(eur(s.gross)).toBe(200);
    expect(eur(s.fees)).toBe(1);
    expect(eur(s.proceeds)).toBe(199);
    expect(eur(s.costBasis)).toBe(100.5);
    expect(eur(s.gain)).toBe(98.5);
    expect(eur(s.taxBefore)).toBe(47.98); // base 252,50
    expect(eur(s.taxAfter)).toBe(66.69); // base 351
    expect(eur(s.tax)).toBe(18.71);
    expect(eur(s.netProfit)).toBe(79.79);
    expect(s.sales[0].lots).toHaveLength(1);
    expect(s.sales[0].lots[0].days).toBe(118);
    expect(eur(s.sales[0].breakEven)).toBe(20.3); // (100,50 + 1) / 5
  });
  it("venta parcial consume lotes por FIFO", () => {
    const s = simulate(txs, [{ symbol: NUEVA, shares: "1", price: "100" }], opts);
    expect(eur(s.costBasis)).toBe(76.16);
    expect(eur(s.gain)).toBe(22.84); // 100 - 1 - 76,16
  });
  it("venta con pérdida reduce la cuota (compensa la ganancia de mayo)", () => {
    const s = simulate(txs, [{ symbol: NUEVA, shares: "all", price: "50" }], opts);
    expect(eur(s.gain)).toBe(-53.32);
    expect(s.sales[0].blocked).toBe(false);
    expect(eur(s.tax)).toBe(-10.14); // 37,84 - 47,98
    expect(eur(s.netProfit)).toBe(-43.18);
    const ideas = harvestIdeas(txs, new Map([[NUEVA, "50"], [ACME, "40"]]), opts);
    expect(ideas.map((i) => i.symbol)).toEqual([NUEVA]);
    expect(eur(ideas[0].taxSaving)).toBe(10.14);
  });
  it("regla de los 2 meses: pérdida bloqueada si quedan acciones compradas hace < 2 meses", () => {
    const partial = simulate(txs, [{ symbol: NUEVA, shares: "1", price: "50" }], { fee: "1", date: "2026-04-15" });
    expect(partial.sales[0].blocked).toBe(true);
    expect(eur(partial.computableGain)).toBe(0);
    expect(partial.warnings.join(" ")).toMatch(/2 meses/);
    // Vendiendo todo, las acciones compradas en la ventana son las que se venden: computa
    const all = simulate(txs, [{ symbol: NUEVA, shares: "all", price: "50" }], { fee: "1", date: "2026-04-15" });
    expect(all.sales[0].blocked).toBe(false);
  });
  it("vender toda la cartera suma ventas e impuestos en una sola cuota", () => {
    const s = simulate(
      txs,
      [
        { symbol: ACME, shares: "all", price: "40" },
        { symbol: NUEVA, shares: "all", price: "50" },
      ],
      opts,
    );
    expect(eur(s.gain)).toBe(45.18); // 98,50 - 53,32
    expect(eur(s.fees)).toBe(2);
    // base = 5 + 247,50 + 45,18 = 297,68 → 56,56
    expect(eur(s.taxAfter)).toBe(56.56);
    expect(eur(s.tax)).toBe(8.58);
  });
  it("sin ganancias previas, una pérdida no ahorra impuestos y queda pendiente", () => {
    const s = simulate(txs, [{ symbol: NUEVA, shares: "all", price: "50" }], { fee: "1", date: "2027-01-10" });
    expect(eur(s.tax)).toBe(0);
    expect(eur(s.pendingLossesAfter)).toBe(53.32);
  });
  it("precio necesario para un beneficio neto objetivo", () => {
    const p = priceForNetProfit(txs, { symbol: ACME, shares: "all" }, "79,79", opts);
    expect(eur(p)).toBe(40);
    const s = simulate(txs, [{ symbol: ACME, shares: "all", price: p.toFixed() }], opts);
    expect(eur(s.netProfit)).toBeGreaterThanOrEqual(79.79);
  });
  it("valida la entrada", () => {
    expect(() => simulate(txs, [{ symbol: ACME, shares: "6", price: "40" }], opts)).toThrow(/Solo tienes 5/);
    expect(() => simulate(txs, [{ symbol: "XX", shares: "1", price: "40" }], opts)).toThrow(SimError);
    expect(() => simulate(txs, [{ symbol: ACME, shares: "1", price: "-4" }], opts)).toThrow(/Precio/);
    expect(() => simulate(txs, [{ symbol: ACME, shares: "0", price: "4" }], opts)).toThrow(/acciones/);
    expect(() => simulate(txs, [{ symbol: ACME, shares: "1", price: "4" }], { fee: "abc", date: "2026-06-01" })).toThrow(/Comisión/);
    expect(() => simulate(txs, [], opts)).toThrow(SimError);
  });
  it("comisión configurable (Direct Price 2 €)", () => {
    const s = simulate(txs, [{ symbol: ACME, shares: "all", price: "40" }], { fee: "2", date: "2026-06-01" });
    expect(eur(s.proceeds)).toBe(198);
  });
});

describe("precio objetivo extremo", () => {
  it("un objetivo enorme da un error claro (no «Precio no válido»)", () => {
    expect(() => priceForNetProfit(txs, { symbol: ACME, shares: "all" }, "999999999999999", opts)).toThrow(/no se alcanza/);
  });
  it("un objetivo negativo (aceptar pérdida) devuelve un precio por debajo del coste", () => {
    const p = priceForNetProfit(txs, { symbol: ACME, shares: "all" }, "-50", opts);
    expect(eur(p)).toBeLessThan(20.3);
  });
});
