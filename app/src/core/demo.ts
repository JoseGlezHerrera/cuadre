/**
 * Datos de ejemplo: seis meses inventados (nómina, alquiler, compras, plan de inversión, una venta con
 * ganancia, una posición en pérdidas, intereses y un dividendo). Sirven para probar la app sin un CSV real
 * (revisores de Google Play, versión web de demostración y capturas de la tienda).
 *
 * Todo es ficticio: los IBAN empiezan por ES00 (dígitos de control inválidos), los ISIN por XX
 * (no es un país) y los identificadores por "demo-".
 */
import { fromTrRow, type TrRow } from "./import/tr";
import type { PriceEntry, RawTx } from "./types";

export const DEMO_PREFIX = "demo-";
export const DEMO_SOURCE = "demo";
export const DEMO_ACCOUNT = "Cuenta de ejemplo";
export const DEMO_OWN_IBAN = "ES0000000000000000002222";
export const DEMO_SYMBOLS = {
  etf: "XX0000000011",
  stock: "XX0000000022",
  tech: "XX0000000033",
} as const;

export const isDemoId = (id: string) => id.startsWith(DEMO_PREFIX);
export const isDemoSymbol = (s: string) => s.startsWith("XX");

// PRNG determinista (mulberry32): mismas cifras en cada carga y en las capturas
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const money = (n: number) => {
  const s = (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
};
const qty = (n: number) => n.toFixed(6).replace(/\.?0+$/, "");
const pad = (n: number) => String(n).padStart(2, "0");

interface Ctx {
  rows: TrRow[];
  n: number;
}

// La demo imita una cuenta de Trade Republic y pasa por el mismo traductor que un CSV real
function add(ctx: Ctx, date: string, hour: number, partial: Partial<TrRow> & Pick<TrRow, "type">): void {
  ctx.n++;
  ctx.rows.push({
    id: `${DEMO_PREFIX}${pad(ctx.n).padStart(4, "0")}`,
    ts: `${date}T${pad(hour)}:${pad((ctx.n * 7) % 60)}:00.000Z`,
    date,
    accountType: "DEFAULT",
    trCategory: "CASH",
    assetClass: "",
    name: "",
    symbol: "",
    shares: null,
    price: null,
    amount: null,
    fee: null,
    tax: null,
    currency: "EUR",
    description: "",
    counterpartyName: "",
    counterpartyIban: "",
    mccCode: "",
    ...partial,
  });
}

const card = (ctx: Ctx, date: string, name: string, amount: number, mcc: string, hour = 13) =>
  add(ctx, date, hour, { type: "CARD_TRANSACTION", name, amount: money(-amount), description: name, mccCode: mcc });

/** Genera los movimientos de los 6 meses que terminan en `today` (sin fechas futuras). */
export function demoTransactions(today = new Date()): RawTx[] {
  const r = rng(20261202);
  const ctx: Ctx = { rows: [], n: 0 };
  const endY = today.getFullYear();
  const endM = today.getMonth(); // 0-11
  const todayIso = `${endY}-${pad(endM + 1)}-${pad(today.getDate())}`;

  const supermarkets = ["MERCADONA TELDE", "HIPERDINO JINAMAR", "LIDL TELDE", "SPAR SAN GREGORIO"];
  const restaurants = [
    ["GUACHINCHE EL LAUREL", "5812"],
    ["BAR LA MAREA", "5813"],
    ["CAFETERIA EL PUERTO", "5814"],
    ["PIZZERIA MELENARA", "5812"],
  ] as const;

  for (let k = 5; k >= 0; k--) {
    const first = new Date(Date.UTC(endY, endM - k, 1));
    const y = first.getUTCFullYear();
    const m = first.getUTCMonth() + 1;
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const d = (day: number) => `${y}-${pad(m)}-${pad(Math.min(day, days))}`;
    const ok = (day: number) => d(day) <= todayIso;
    const monthIdx = 5 - k; // 0 = el más antiguo

    if (ok(1)) {
      add(ctx, d(1), 8, {
        type: "TRANSFER_OUTBOUND",
        name: "INMOBILIARIA ATLANTICO SL",
        counterpartyName: "INMOBILIARIA ATLANTICO SL",
        counterpartyIban: "ES0000000000000000003333",
        amount: "-650",
        description: "Alquiler",
      });
    }
    if (ok(2)) {
      add(ctx, d(2), 9, {
        type: "DIRECT_DEBIT",
        name: "ENDESA ENERGIA",
        counterpartyName: "ENDESA ENERGIA",
        amount: money(-(48 + r() * 22)),
        description: "Recibo luz",
      });
      card(ctx, d(2), "NETFLIX.COM", 13.99, "4899", 20);
    }
    if (ok(5)) card(ctx, d(5), "SPOTIFY", 11.99, "5815", 7);
    if (ok(6)) card(ctx, d(6), "FITNESS TELDE", 34.9, "7997", 18);

    // Plan de inversión mensual (sin comisión) en un ETF que va subiendo con altibajos
    const etfPrice = 92 + monthIdx * 2.2 + (r() - 0.5) * 3;
    if (ok(3)) {
      add(ctx, d(3), 10, {
        trCategory: "TRADING",
        type: "SAVINGS_PLAN_EXECUTION",
        assetClass: "FUND",
        name: "FONDO INDEXADO MUNDIAL DEMO",
        symbol: DEMO_SYMBOLS.etf,
        shares: qty(150 / etfPrice),
        price: etfPrice.toFixed(4),
        amount: "-150",
        description: "Savings plan execution",
      });
    }

    // Compras del día a día
    const nSuper = 6 + Math.floor(r() * 3);
    for (let i = 0; i < nSuper; i++) {
      const day = 2 + Math.floor((i * days) / nSuper) + Math.floor(r() * 3);
      if (ok(day)) card(ctx, d(day), supermarkets[Math.floor(r() * supermarkets.length)], 14 + r() * 70, "5411", 18);
    }
    const nRest = 3 + Math.floor(r() * 4) + (monthIdx === 4 ? 4 : 0); // un mes con más salidas
    for (let i = 0; i < nRest; i++) {
      const [name, mcc] = restaurants[Math.floor(r() * restaurants.length)];
      const day = 3 + Math.floor(r() * (days - 3));
      if (ok(day)) card(ctx, d(day), name, 6 + r() * 38, mcc, 21);
    }
    for (const day of [9, 23]) {
      if (ok(day)) card(ctx, d(day), "CEPSA TELDE", 35 + r() * 20, "5541", 17);
    }
    if (ok(14)) card(ctx, d(14), "AMAZON EU SARL", 12 + r() * 60, "5942", 22);
    if (monthIdx === 2 && ok(19)) card(ctx, d(19), "ZARA LAS ARENAS", 59.95, "5651", 12);
    if (monthIdx === 3 && ok(11)) card(ctx, d(11), "BINTER CANARIAS", 89.4, "3000", 11);

    // Ingresos: nómina y traspaso desde otra cuenta propia
    if (ok(27)) {
      add(ctx, d(27), 6, {
        type: "TRANSFER_INBOUND",
        name: "INNOVA CANARIAS SL",
        counterpartyName: "INNOVA CANARIAS SL",
        counterpartyIban: "ES0000000000000000001111",
        amount: "1850",
        description: "Nomina",
      });
    }
    if (ok(15)) {
      add(ctx, d(15), 12, {
        type: "TRANSFER_INSTANT_INBOUND",
        name: "ANA PEREZ GARCIA",
        counterpartyName: "ANA PEREZ GARCIA",
        counterpartyIban: DEMO_OWN_IBAN,
        amount: "200",
        description: "Traspaso",
      });
    }
    // Intereses del efectivo, con retención del 19 %
    const last = `${y}-${pad(m)}-${pad(days)}`;
    if (last <= todayIso) {
      const interest = 4 + r() * 2;
      add(ctx, last, 23, { type: "INTEREST_PAYMENT", name: "Intereses", amount: money(interest), tax: money(-interest * 0.19), description: "Interest payment" });
    }

    // Operaciones sueltas
    if (monthIdx === 0 && ok(10)) {
      add(ctx, d(10), 11, { trCategory: "TRADING", type: "BUY", assetClass: "STOCK", name: "ACCION DEMO SA", symbol: DEMO_SYMBOLS.stock, shares: "10", price: "42", amount: "-420", fee: "-1" });
    }
    if (monthIdx === 1 && ok(12)) {
      add(ctx, d(12), 15, { trCategory: "TRADING", type: "BUY", assetClass: "STOCK", name: "TECNOLOGICA DEMO", symbol: DEMO_SYMBOLS.tech, shares: "3", price: "120", amount: "-360", fee: "-1" });
    }
    if (monthIdx === 2 && ok(20)) {
      add(ctx, d(20), 9, { type: "DIVIDEND", assetClass: "STOCK", name: "ACCION DEMO SA", symbol: DEMO_SYMBOLS.stock, amount: "12.4", tax: "-2.36", description: "Dividend" });
    }
    if (monthIdx === 3 && ok(18)) {
      add(ctx, d(18), 16, { trCategory: "TRADING", type: "SELL", assetClass: "STOCK", name: "ACCION DEMO SA", symbol: DEMO_SYMBOLS.stock, shares: "4", price: "55", amount: "220", fee: "-1" });
    }
  }
  return ctx.rows.map((r) => fromTrRow(r, DEMO_SOURCE, DEMO_ACCOUNT));
}

/** Regla de ejemplo: el alquiler (transferencia) se clasifica como hogar. */
export const DEMO_RULES = [{ pattern: "INMOBILIARIA ATLANTICO SL", category: "Hogar y suministros" }];

/** Precios «actuales» de las posiciones de ejemplo. */
export function demoPrices(today = new Date()): PriceEntry[] {
  const at = today.toISOString();
  return [
    { symbol: DEMO_SYMBOLS.etf, price: "104.2", updatedAt: at },
    { symbol: DEMO_SYMBOLS.stock, price: "58.1", updatedAt: at },
    { symbol: DEMO_SYMBOLS.tech, price: "96", updatedAt: at },
  ];
}
