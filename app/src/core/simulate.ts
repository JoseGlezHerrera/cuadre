/**
 * Simulador «¿y si vendo hoy?»: qué te queda en la cuenta y cuánto ganas de verdad después de la
 * comisión del bróker y del IRPF del ahorro, teniendo en cuenta lo que ya has realizado este año.
 */
import { Big, DECIMAL_RE, ZERO, big } from "./money";
import { buildLedger, type Lot } from "./portfolio";
import { savingsPartsOf, yearFigures } from "./reports";
import { savingsBase, savingsTax } from "./tax-es";
import type { Tx } from "./types";

export class SimError extends Error {}

export interface SellOrder {
  symbol: string;
  shares: string; // acciones a vender ("" o "all" = todas)
  price: string; // precio por acción en EUR
}

export interface LotUse {
  buyId: string;
  date: string;
  shares: Big;
  cost: Big;
  days: number; // antigüedad en días
}

export interface SaleSim {
  symbol: string;
  name: string;
  assetClass: string;
  shares: Big;
  heldShares: Big;
  price: Big;
  gross: Big; // acciones × precio
  fee: Big;
  proceeds: Big; // lo que entra en la cuenta: bruto - comisión
  costBasis: Big; // coste FIFO de esas acciones, con comisiones de compra
  gain: Big; // proceeds - costBasis
  blocked: boolean; // pérdida no computable por la regla de los 2 meses
  breakEven: Big; // precio al que no ganas ni pierdes (antes de impuestos)
  lots: LotUse[];
}

export interface Simulation {
  year: number;
  date: string;
  sales: SaleSim[];
  gross: Big;
  fees: Big;
  proceeds: Big;
  costBasis: Big;
  gain: Big; // antes de impuestos
  computableGain: Big; // lo que entra en la base (sin pérdidas bloqueadas)
  taxBefore: Big; // cuota del ahorro del año sin esta venta
  taxAfter: Big; // cuota del ahorro del año con esta venta
  tax: Big; // diferencia: lo que te cuesta (o ahorra, si es negativo) esta venta
  netProfit: Big; // gain - tax
  effectiveRate: number | null; // tax / gain
  pendingLossesAfter: Big;
  warnings: string[];
}

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

export const todayIso = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

function parsePositive(v: string, what: string): Big {
  const s = v.trim().replace(",", ".");
  if (!DECIMAL_RE.test(s) || !big(s).gt(0)) throw new SimError(`${what} no válido`);
  return big(s);
}

/** ¿Hay compras periódicas recientes de este valor? (plan de inversión) */
export function hasRecurringBuys(txs: readonly Tx[], symbol: string, date: string): boolean {
  const from = addMonths(date, -3);
  const recent = txs.filter((t) => t.symbol === symbol && t.date >= from && t.date <= date && big(t.shares).gt(0));
  const planLike = recent.some(
    (t) => /SAVINGS_PLAN/i.test(t.type) || /savings plan|sparplan|plan de inversi/i.test(t.description),
  );
  return planLike || new Set(recent.map((t) => t.date.slice(0, 7))).size >= 2;
}

export function simulate(txs: readonly Tx[], orders: readonly SellOrder[], opts: { fee: string; date?: string }): Simulation {
  if (!orders.length) throw new SimError("No hay nada que vender");
  const date = opts.date ?? todayIso();
  const year = Number(date.slice(0, 4));
  const feeStr = opts.fee.trim().replace(",", ".") || "0";
  if (!DECIMAL_RE.test(feeStr) || big(feeStr).lt(0)) throw new SimError("Comisión no válida");
  const fee = big(feeStr);

  const withSymbol = txs.filter((t) => t.symbol && t.date <= date);
  const ledger = buildLedger(withSymbol);
  const positions = new Map(ledger.positions.map((p) => [p.symbol, p]));
  const assetClass = new Map<string, string>();
  for (const t of withSymbol) if (t.assetClass) assetClass.set(t.symbol, t.assetClass);

  const warnings: string[] = [];
  const sales: SaleSim[] = [];
  // Lotes que quedan por símbolo después de las ventas simuladas (para la regla de los 2 meses)
  const remaining = new Map<string, Lot[]>();

  for (const o of orders) {
    const pos = positions.get(o.symbol);
    if (!pos) throw new SimError("No tienes ese valor en cartera");
    const lots = remaining.get(o.symbol) ?? pos.lots.map((l) => ({ ...l }));
    const held = lots.reduce((a, l) => a.plus(l.shares), ZERO);
    const shares = !o.shares.trim() || o.shares === "all" ? held : parsePositive(o.shares, "Número de acciones");
    if (shares.gt(held)) throw new SimError(`Solo tienes ${held.toFixed()} acciones de ${pos.name}`);
    const price = parsePositive(o.price, "Precio");

    let left = shares;
    let basis = ZERO;
    const used: LotUse[] = [];
    while (left.gt(0) && lots.length) {
      const lot = lots[0];
      const take = lot.shares.lt(left) ? lot.shares : left;
      const part = lot.cost.times(take).div(lot.shares);
      used.push({ buyId: lot.buyId, date: lot.date, shares: take, cost: part, days: daysBetween(lot.date, date) });
      basis = basis.plus(part);
      lot.shares = lot.shares.minus(take);
      lot.cost = lot.cost.minus(part);
      left = left.minus(take);
      if (lot.shares.lte(0)) lots.shift();
    }
    remaining.set(o.symbol, lots);

    const gross = shares.times(price).round(2);
    const proceeds = gross.minus(fee);
    const costBasis = basis.round(2);
    sales.push({
      symbol: o.symbol,
      name: pos.name,
      assetClass: assetClass.get(o.symbol) ?? "",
      shares,
      heldShares: held,
      price,
      gross,
      fee,
      proceeds,
      costBasis,
      gain: proceeds.minus(costBasis),
      blocked: false,
      breakEven: costBasis.plus(fee).div(shares),
      lots: used,
    });
  }

  // Regla de los 2 meses: pérdida bloqueada si siguen en cartera acciones del mismo valor
  // compradas en los 2 meses anteriores a la venta
  const from = addMonths(date, -2);
  for (const s of sales) {
    if (s.gain.gte(0)) continue;
    s.blocked = (remaining.get(s.symbol) ?? []).some((l) => l.date >= from && l.shares.gt(0));
    if (s.blocked) {
      warnings.push(
        `${s.name}: has comprado en los últimos 2 meses y esas acciones siguen en cartera, así que la pérdida no se puede compensar hasta que las vendas (regla de los 2 meses).`,
      );
    } else if (hasRecurringBuys(txs, s.symbol, date)) {
      warnings.push(
        `${s.name}: tienes compras periódicas de este valor. Si el plan vuelve a comprar en los 2 meses siguientes a la venta, la pérdida quedará bloqueada.`,
      );
    }
    if (s.lots.some((l) => l.days < 0)) warnings.push("Hay compras con fecha posterior a la de la venta simulada.");
  }

  const figures = yearFigures(txs.filter((t) => t.date <= date), year);
  const parts = savingsPartsOf(figures);
  const gain = sales.reduce((a, s) => a.plus(s.gain), ZERO);
  const computableGain = sales.reduce((a, s) => (s.blocked ? a : a.plus(s.gain)), ZERO);
  const taxBefore = savingsTax(savingsBase(parts).base);
  const after = savingsBase({ rcm: parts.rcm, gains: parts.gains.plus(computableGain) });
  const taxAfter = savingsTax(after.base);
  const tax = taxAfter.minus(taxBefore);
  if (sales.some((s) => /FUND/i.test(s.assetClass))) {
    warnings.push(
      "Es un fondo de inversión: si lo que quieres es cambiar de fondo, un traspaso entre fondos no tributa (si tu bróker lo permite).",
    );
  }
  warnings.push(...ledger.warnings);

  return {
    year,
    date,
    sales,
    gross: sales.reduce((a, s) => a.plus(s.gross), ZERO),
    fees: sales.reduce((a, s) => a.plus(s.fee), ZERO),
    proceeds: sales.reduce((a, s) => a.plus(s.proceeds), ZERO),
    costBasis: sales.reduce((a, s) => a.plus(s.costBasis), ZERO),
    gain,
    computableGain,
    taxBefore,
    taxAfter,
    tax,
    netProfit: gain.minus(tax),
    effectiveRate: gain.gt(0) ? Number(tax.div(gain).toFixed(6)) : null,
    pendingLossesAfter: after.pendingLosses,
    warnings,
  };
}

/**
 * Precio por acción necesario para ganar `target` € netos (después de comisión e impuestos)
 * vendiendo `shares` acciones. Búsqueda binaria: el beneficio neto crece con el precio.
 */
export function priceForNetProfit(
  txs: readonly Tx[],
  order: Omit<SellOrder, "price">,
  target: string,
  opts: { fee: string; date?: string },
): Big {
  const goalStr = target.trim().replace(",", ".") || "0";
  if (!DECIMAL_RE.test(goalStr)) throw new SimError("Objetivo no válido");
  const goal = big(goalStr);
  const net = (p: Big) => simulate(txs, [{ ...order, price: p.toFixed(6) }], opts).netProfit;
  // Techo de precio dentro de lo que acepta la validación (15 dígitos enteros)
  const CAP = new Big("100000000000000");
  let lo = new Big("0.000001");
  let hi = new Big(1);
  while (hi.lt(CAP) && net(hi).lt(goal)) hi = hi.times(2);
  if (hi.gt(CAP)) hi = CAP;
  if (net(hi).lt(goal)) throw new SimError("Ese objetivo no se alcanza con un precio razonable");
  for (let i = 0; i < 80; i++) {
    const mid = lo.plus(hi).div(2);
    if (net(mid).gte(goal)) hi = mid;
    else lo = mid;
    if (hi.minus(lo).lt("0.000001")) break;
  }
  return hi.round(2, Big.roundUp);
}

export interface HarvestIdea {
  symbol: string;
  name: string;
  loss: Big; // pérdida que realizarías (negativa)
  taxSaving: Big; // cuánto bajaría tu cuota del ahorro este año
}

/**
 * Posiciones en pérdidas cuya venta compensaría ganancias ya realizadas este año.
 * Informativo: vender para recomprar enseguida activa la regla de los 2 meses.
 */
export function harvestIdeas(
  txs: readonly Tx[],
  prices: ReadonlyMap<string, string>,
  opts: { fee: string; date?: string },
): HarvestIdea[] {
  const date = opts.date ?? todayIso();
  const ledger = buildLedger(txs.filter((t) => t.symbol && t.date <= date));
  const out: HarvestIdea[] = [];
  for (const p of ledger.positions) {
    const price = prices.get(p.symbol);
    if (!price) continue;
    const sim = simulate(txs, [{ symbol: p.symbol, shares: "all", price }], opts);
    const s = sim.sales[0];
    if (s.gain.lt(0) && !s.blocked && sim.tax.lt(0)) {
      out.push({ symbol: p.symbol, name: p.name, loss: s.gain, taxSaving: sim.tax.abs() });
    }
  }
  return out.sort((a, b) => b.taxSaving.cmp(a.taxSaving));
}
