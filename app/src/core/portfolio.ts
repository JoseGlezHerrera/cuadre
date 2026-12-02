/**
 * Cartera: lotes FIFO, ganancias realizadas y XIRR.
 *
 * FIFO es el método que exige Hacienda para valores homogéneos. Las comisiones de compra
 * suman al valor de adquisición; las de venta restan del valor de transmisión.
 */
import { Big, ZERO, big } from "./money";
import type { Tx } from "./types";

type LedgerTx = Pick<Tx, "id" | "ts" | "date" | "trCategory" | "type" | "name" | "symbol" | "shares" | "price" | "amount" | "fee" | "tax">;

export interface Lot {
  buyId: string;
  date: string;
  shares: Big;
  cost: Big; // coste total restante del lote, comisiones incluidas
}

export interface Sale {
  id: string;
  symbol: string;
  name: string;
  date: string;
  shares: Big;
  proceeds: Big; // neto de comisiones
  costBasis: Big;
  consumedBuyIds: string[];
  gain: Big;
}

export interface Position {
  symbol: string;
  name: string;
  lots: Lot[];
  shares: Big;
  cost: Big;
}

export interface Buy {
  id: string;
  symbol: string;
  date: string;
  shares: Big;
  cost: Big;
}

export interface Ledger {
  positions: Position[];
  sales: Sale[];
  buys: Buy[];
  cashflows: { date: string; amount: Big }[]; // para XIRR: negativo = aportación
  warnings: string[];
}

const BUY_TYPE = /BUY|SAVINGS_PLAN|SAVEBACK|ROUND_UP/;

export function isBuy(t: LedgerTx): boolean {
  const ty = t.type.toUpperCase();
  if (!t.symbol || ty.includes("IPO_SUBSCRIPTION") || ty.includes("SELL")) return false;
  if (!big(t.shares).abs().gt(0)) return false;
  return BUY_TYPE.test(ty) && (t.trCategory === "TRADING" || /SAVINGS_PLAN|SAVEBACK|ROUND_UP/.test(ty));
}

export function isSell(t: LedgerTx): boolean {
  return !!t.symbol && t.type.toUpperCase().includes("SELL") && big(t.shares).abs().gt(0);
}

const grossValue = (t: LedgerTx): Big =>
  t.amount && !big(t.amount).eq(0) ? big(t.amount).abs() : big(t.shares).abs().times(big(t.price)).round(2);

export function buildLedger(txs: readonly LedgerTx[]): Ledger {
  const sorted = [...txs].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : 1));
  const positions = new Map<string, Position>();
  const sales: Sale[] = [];
  const buys: Buy[] = [];
  const cashflows: Ledger["cashflows"] = [];
  const warnings: string[] = [];
  // Comisiones ligadas a un ISIN fuera de la orden (acceso a IPO): se suman al siguiente lote
  const pendingFees = new Map<string, Big>();

  for (const t of sorted) {
    if (!t.symbol) continue;
    let pos = positions.get(t.symbol);
    if (!pos) {
      pos = { symbol: t.symbol, name: t.name || t.symbol, lots: [], shares: ZERO, cost: ZERO };
      positions.set(t.symbol, pos);
    }
    if (t.name) pos.name = t.name;

    if (isBuy(t)) {
      const shares = big(t.shares).abs();
      const fee = big(t.fee).abs().plus(big(t.tax).abs()).plus(pendingFees.get(t.symbol) ?? ZERO);
      pendingFees.delete(t.symbol);
      const cost = grossValue(t).plus(fee);
      pos.lots.push({ buyId: t.id, date: t.date, shares, cost });
      buys.push({ id: t.id, symbol: t.symbol, date: t.date, shares, cost });
      cashflows.push({ date: t.date, amount: cost.times(-1) });
    } else if (isSell(t)) {
      const shares = big(t.shares).abs();
      const proceeds = grossValue(t).minus(big(t.fee).abs()).minus(big(t.tax).abs());
      let remaining = shares;
      let basis = ZERO;
      const consumed: string[] = [];
      while (remaining.gt(0) && pos.lots.length) {
        const lot = pos.lots[0];
        const take = lot.shares.lt(remaining) ? lot.shares : remaining;
        const part = lot.cost.times(take).div(lot.shares);
        basis = basis.plus(part);
        consumed.push(lot.buyId);
        lot.shares = lot.shares.minus(take);
        lot.cost = lot.cost.minus(part);
        remaining = remaining.minus(take);
        if (lot.shares.lte(0)) pos.lots.shift();
      }
      if (remaining.gt(0)) {
        warnings.push(
          `Venta de ${shares.toString()} ${pos.name} el ${t.date} sin compras suficientes en los datos. ` +
            "Importa el histórico completo desde que abriste la cuenta.",
        );
      }
      const p = proceeds.round(2);
      const b = basis.round(2);
      sales.push({
        id: t.id,
        symbol: t.symbol,
        name: pos.name,
        date: t.date,
        shares,
        proceeds: p,
        costBasis: b,
        consumedBuyIds: consumed,
        gain: p.minus(b),
      });
      cashflows.push({ date: t.date, amount: proceeds });
    } else if (t.type.toUpperCase().includes("IPO") && t.fee && !big(t.fee).eq(0)) {
      pendingFees.set(t.symbol, (pendingFees.get(t.symbol) ?? ZERO).plus(big(t.fee).abs()));
    }
  }

  const open: Position[] = [];
  for (const p of positions.values()) {
    p.shares = p.lots.reduce((a, l) => a.plus(l.shares), ZERO);
    p.cost = p.lots.reduce((a, l) => a.plus(l.cost), ZERO);
    if (p.shares.gt(0)) open.push(p);
  }
  return { positions: open, sales, buys, cashflows, warnings };
}

function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/**
 * Regla de los 2 meses (art. 33.5.f LIRPF): una pérdida no se puede imputar todavía si se han
 * comprado valores homogéneos en los 2 meses anteriores o posteriores a la venta (y siguen en
 * cartera). Aproximación: compra del mismo ISIN en esa ventana que no sea uno de los lotes vendidos.
 */
export function isLossBlocked(sale: Sale, buys: readonly Buy[]): boolean {
  if (sale.gain.gte(0)) return false;
  const from = addMonths(sale.date, -2);
  const to = addMonths(sale.date, 2);
  const consumed = new Set(sale.consumedBuyIds);
  return buys.some((b) => b.symbol === sale.symbol && !consumed.has(b.id) && b.date >= from && b.date <= to);
}

/** Rentabilidad anual ponderada por dinero (TIR). null si no se puede calcular con sentido. */
export function xirr(flows: { date: string; amount: Big }[], minYears = 30 / 365): number | null {
  const f = flows.map((x) => ({ t: Date.parse(`${x.date}T00:00:00Z`), v: Number(x.amount.toString()) })).filter((x) => x.v !== 0);
  if (f.length < 2 || f.every((x) => x.v > 0) || f.every((x) => x.v < 0)) return null;
  const t0 = Math.min(...f.map((x) => x.t));
  const years = f.map((x) => ({ y: (x.t - t0) / (365 * 86_400_000), v: x.v }));
  // Anualizar periodos cortos infla la cifra: por debajo del mínimo no se calcula
  if (Math.max(...years.map((x) => x.y)) < minYears - 1e-9) return null;

  const npv = (r: number) => years.reduce((acc, x) => acc + x.v / Math.pow(1 + r, x.y), 0);
  let lo = -0.99;
  let hi = 10; // +1000 %
  let fLo = npv(lo);
  const fHi = npv(hi);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || fLo * fHi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-9 || hi - lo < 1e-10) return mid;
    if (fLo * fMid < 0) hi = mid;
    else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}
