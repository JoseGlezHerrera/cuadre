/**
 * Planes de inversión con la app de verdad (store real, almacenamiento simulado, precios simulados): recuperar
 * lo que tocaba sin duplicar, compras pendientes de precio y cuadre con el CSV del bróker.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppData } from "./core/types";
import type { DayPrice } from "./market";

const disk: { saved: AppData | null } = { saved: null };
vi.mock("./storage", () => ({
  loadData: async () =>
    disk.saved ? { data: structuredClone(disk.saved), status: "ok" } : { data: (await import("./core/types")).emptyData(), status: "empty" },
  saveData: async (d: AppData) => {
    await new Promise((r) => setTimeout(r, 2));
    disk.saved = structuredClone(d);
  },
  wipeData: async () => {
    disk.saved = null;
  },
  shareTextFile: async () => undefined,
}));
vi.mock("@capacitor/filesystem", () => ({ Directory: {}, Encoding: {}, Filesystem: {} }));

const ISIN = "IE00BK5BQT80";
const SAMPLE = readFileSync(join(__dirname, "core", "__tests__", "fixtures", "sample.csv"), "utf8");
const HEADER = SAMPLE.split("\n")[0];
const COLS = HEADER.split(",").map((c) => c.replace(/"/g, ""));
const row = (over: Record<string, string>) => {
  const base: Record<string, string> = { account_type: "DEFAULT", category: "TRADING", type: "BUY", asset_class: "FUND", currency: "EUR", name: "ETF MUNDO", symbol: ISIN, ...over };
  return COLS.map((c) => `"${base[c] ?? ""}"`).join(",");
};
const buy = (id: string, date: string, amount = "-50.00") =>
  row({ datetime: `${date}T08:10:00.000Z`, date, shares: "1.4", price: "35.71", amount, transaction_id: id, description: "Savings plan execution" });
const card = (id: string, date: string) => row({ datetime: `${date}T12:00:00.000Z`, date, category: "CASH", type: "CARD_TRANSACTION", asset_class: "", name: "SUPER", symbol: "", amount: "-10", transaction_id: id });
const csv = (...rows: string[]) => [HEADER, ...rows].join("\n");

async function setup(prices: (isin: string, date: string) => string | null) {
  const { store } = await import("./store");
  const { createPlans } = await import("./plans");
  const { deviceIsoDate } = await import("./core/market/dates");
  const asked: { isin: string; date: string }[][] = [];
  const market = {
    pricesOn: async (reqs: readonly { isin: string; date: string }[]) => {
      asked.push([...reqs]);
      const out = new Map<string, DayPrice>();
      for (const r of reqs) {
        const p = prices(r.isin, r.date);
        if (p) out.set(`${r.isin}|${r.date}`, { priceEur: p, date: r.date, source: "close", code: "VWCE.XETRA", currency: "EUR", nativePrice: p });
      }
      return out;
    },
  };
  await store.init();
  const plans = createPlans({ market, store, today: () => deviceIsoDate(new Date()) });
  const importText = async (text: string) => {
    const r = await store.importFile({ name: "export.csv", bytes: new TextEncoder().encode(text) });
    if (r.kind !== "report") throw new Error("se esperaba un informe");
    return r.report;
  };
  return { store, plans, asked, importText };
}

describe("planes de inversión en la app", () => {
  beforeEach(() => {
    disk.saved = null;
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T10:00:00"));
  });
  afterEach(() => vi.useRealTimers());

  it("al abrir: apunta lo que tocaba desde que empezó, una sola vez aunque se procese dos veces a la vez", async () => {
    const s = await setup(() => "40");
    await s.importText(csv(card("c-1", "2026-09-30")));
    await s.store.createPlan({ isin: ISIN, name: "ETF MUNDO", amount: "50", day: 2, start: "2026-10-01" });
    await Promise.all([s.plans.process(), s.plans.process()]);
    const est = s.store.data.value.transactions.filter((t) => t.source === "plan");
    expect(est.map((t) => t.date).sort()).toEqual(["2026-10-02", "2026-11-02", "2026-12-02"]);
    expect(est.every((t) => t.shares === "1.25" && t.amount === "-50.00")).toBe(true);
    // Lo que se pide para los precios: el valor y la fecha de cada compra (nada de importes)
    expect(s.asked[0]).toEqual([
      { isin: ISIN, date: "2026-10-02" },
      { isin: ISIN, date: "2026-11-02" },
      { isin: ISIN, date: "2026-12-02" },
    ]);
    const n = s.asked.length;
    await s.plans.process();
    expect(s.asked.length).toBe(n); // nada pendiente: ni se piden precios
    expect(s.store.data.value.transactions.filter((t) => t.source === "plan")).toHaveLength(3);
  });

  it("sin precio de ese día: queda pendiente y se puede apuntar con tu precio", async () => {
    const s = await setup((_, date) => (date === "2026-11-02" ? null : "40"));
    await s.importText(csv(card("c-1", "2026-09-30")));
    await s.store.createPlan({ isin: ISIN, name: "ETF MUNDO", amount: "50", day: 2, start: "2026-10-01" });
    await s.plans.process();
    expect(s.plans.pending.value.map((r) => r.date)).toEqual(["2026-11-02"]);
    await s.plans.setManualPrice(s.plans.pending.value[0], "41.5");
    expect(s.plans.pending.value).toEqual([]);
    const t = s.store.data.value.transactions.find((x) => x.id.endsWith("2026-11-02"))!;
    expect(t).toMatchObject({ price: "41.5", shares: "1.204819", description: "Compra estimada de tu plan, con el precio que pusiste" });
  });

  it("al importar el CSV: la real sustituye a la estimada (sin duplicar) y lo que no casa queda para decidir", async () => {
    const s = await setup(() => "40");
    await s.importText(csv(card("c-1", "2026-09-30")));
    await s.store.createPlan({ isin: ISIN, name: "ETF MUNDO", amount: "50", day: 2, start: "2026-10-01" });
    await s.plans.process();
    // CSV de octubre y noviembre: la de octubre está; la de noviembre se hizo por otro importe
    const r = await s.importText(csv(buy("tr-oct", "2026-10-02"), buy("tr-nov", "2026-11-03", "-60.00"), card("c-2", "2026-11-30")));
    expect(r.planReplaced).toBe(1);
    expect(r.planDisputed).toBe(1);
    const ids = s.store.data.value.transactions.filter((t) => t.symbol === ISIN).map((t) => t.id).sort();
    expect(ids).toEqual(["plan:" + s.store.data.value.plans[0].id + ":2026-11-02", "plan:" + s.store.data.value.plans[0].id + ":2026-12-02", "tr-nov", "tr-oct"].sort());
    // Decides que la de noviembre es la de 60 €: se quita la estimada
    const plan = s.store.data.value.plans[0];
    await s.store.resolvePlanDispute(plan.id, "2026-11-02", { realTxId: "tr-nov" });
    await s.plans.process();
    expect(s.store.data.value.transactions.filter((t) => t.source === "plan").map((t) => t.date)).toEqual(["2026-12-02"]);
    // Reimportar el mismo CSV no cambia nada ni vuelve a estimar nada
    const again = await s.importText(csv(buy("tr-oct", "2026-10-02"), buy("tr-nov", "2026-11-03", "-60.00"), card("c-2", "2026-11-30")));
    expect(again.planReplaced + again.planDisputed).toBe(0);
    await s.plans.process();
    expect(s.store.data.value.transactions.filter((t) => t.symbol === ISIN)).toHaveLength(3);
  });

  it("si importas antes de que la app apunte la compra, no se estima nada", async () => {
    const s = await setup(() => "40");
    await s.importText(csv(buy("tr-oct", "2026-10-02"), buy("tr-nov", "2026-11-02"), buy("tr-dic", "2026-12-02")));
    await s.store.createPlan({ isin: ISIN, name: "ETF MUNDO", amount: "50", day: 2, start: "2026-10-01" });
    await s.plans.process();
    expect(s.asked).toEqual([]);
    expect(s.store.data.value.transactions.filter((t) => t.source === "plan")).toEqual([]);
    expect(s.store.data.value.plans[0].closed).toEqual(["2026-10-02", "2026-11-02", "2026-12-02"]);
  });

  it("borrar el plan conserva el histórico y no apunta más", async () => {
    const s = await setup(() => "40");
    await s.importText(csv(card("c-1", "2026-09-30")));
    await s.store.createPlan({ isin: ISIN, name: "ETF MUNDO", amount: "50", day: 2, start: "2026-10-01" });
    await s.plans.process();
    await s.store.deletePlan(s.store.data.value.plans[0].id);
    vi.setSystemTime(new Date("2027-03-10T10:00:00"));
    await s.plans.process();
    expect(s.store.data.value.transactions.filter((t) => t.source === "plan")).toHaveLength(3);
  });
});
