/** Informes derivados de los movimientos: resumen mensual, suscripciones, cartera y Renta. */
import { merchantOf, normName } from "./categorize";
import { Big, ZERO, big, cashDelta, toEur } from "./money";
import { buildLedger, isLossBlocked, xirr, type Sale } from "./portfolio";
import { marginal, savingsBase, savingsTax, type SavingsParts } from "./tax-es";
import type { PriceEntry, Tx } from "./types";

export const monthOf = (date: string) => date.slice(0, 7);

export function monthsAvailable(txs: readonly Tx[]): string[] {
  return [...new Set(txs.map((t) => monthOf(t.date)))].sort().reverse();
}

export function yearsAvailable(txs: readonly Tx[], current = new Date().getFullYear()): number[] {
  const ys = new Set(txs.map((t) => Number(t.date.slice(0, 4))));
  ys.add(current);
  return [...ys].sort((a, b) => b - a);
}

export interface MonthSummary {
  month: string;
  income: number;
  spend: number;
  invested: number;
  saved: number;
  balanceEnd: number;
  byCategory: { category: string; amount: number }[];
}

/**
 * Saldo de todas tus cuentas al cierre de `month`, cuenta a cuenta: si el banco da el saldo de cada
 * movimiento (CaixaBank), el último del mes; si no (Trade Republic, cuyo export trae todo el historial),
 * la suma de sus movimientos desde el principio. Sumar movimientos de un banco cuyo export empieza a
 * mitad de su historia daría un número sin sentido.
 */
export function balanceAt(txs: readonly Tx[], month: string): Big {
  const last = new Map<string, { ts: string; v: Big }>();
  const sums = new Map<string, Big>();
  for (const t of txs) {
    if (monthOf(t.date) > month) continue;
    if (t.balance !== null) {
      const prev = last.get(t.account);
      if (!prev || t.ts > prev.ts) last.set(t.account, { ts: t.ts, v: big(t.balance) });
    } else {
      sums.set(t.account, (sums.get(t.account) ?? ZERO).plus(cashDelta(t)));
    }
  }
  let total = ZERO;
  for (const account of new Set([...last.keys(), ...sums.keys()])) {
    total = total.plus(last.get(account)?.v ?? sums.get(account) ?? ZERO);
  }
  return total;
}

export function monthSummary(txs: readonly Tx[], month: string): MonthSummary {
  let income = ZERO;
  let spend = ZERO;
  let invested = ZERO;
  const byCat = new Map<string, Big>();
  for (const t of txs) {
    const m = monthOf(t.date);
    const v = cashDelta(t);
    if (m !== month) continue;
    if (t.kind === "ingreso") income = income.plus(v);
    else if (t.kind === "gasto") {
      spend = spend.minus(v); // una devolución (v > 0) resta gasto
      byCat.set(t.category, (byCat.get(t.category) ?? ZERO).minus(v));
    } else if (t.kind === "inversion") invested = invested.minus(v);
  }
  const byCategory = [...byCat.entries()]
    .map(([category, v]) => ({ category, amount: toEur(v) }))
    .filter((c) => c.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
  return {
    month,
    income: toEur(income),
    spend: toEur(spend),
    invested: toEur(invested),
    saved: toEur(income.minus(spend)),
    balanceEnd: toEur(balanceAt(txs, month)),
    byCategory,
  };
}

export interface MonthPoint {
  month: string;
  income: number;
  spend: number;
  net: number;
}

/** Ingresos, gastos y saldo neto de los `count` meses que terminan en `endMonth` (incluye meses vacíos). */
export function monthlySeries(txs: readonly Tx[], endMonth: string, count = 6): MonthPoint[] {
  const [y, m] = endMonth.split("-").map(Number);
  const months: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const acc = new Map(months.map((mo) => [mo, { income: ZERO, spend: ZERO }]));
  for (const t of txs) {
    const a = acc.get(monthOf(t.date));
    if (!a) continue;
    if (t.kind === "ingreso") a.income = a.income.plus(cashDelta(t));
    else if (t.kind === "gasto") a.spend = a.spend.minus(cashDelta(t));
  }
  return months.map((month) => {
    const a = acc.get(month)!;
    return { month, income: toEur(a.income), spend: toEur(a.spend), net: toEur(a.income.minus(a.spend)) };
  });
}

export type Insight =
  | { kind: "category-up" | "category-down"; category: string; amount: number; average: number; change: number }
  | { kind: "savings-rate"; rate: number; saved: number }
  | { kind: "biggest"; merchant: string; amount: number };

/**
 * Observaciones del mes, calculadas con tus datos: categorías que se desvían de tu media de los
 * 3 meses anteriores (≥ 25 % y ≥ 30 €), tasa de ahorro y el mayor gasto. Máximo 3.
 */
export function monthInsights(txs: readonly Tx[], month: string, today = new Date()): Insight[] {
  // En el mes en curso, «has gastado menos que tu media» no significa nada todavía
  const current = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const inProgress = month >= current;
  const out: Insight[] = [];
  const series = monthlySeries(txs, month, 1)[0];
  const prevMonths = monthlySeries(txs, month, 4).slice(0, 3).map((p) => p.month);
  const withData = new Set(txs.map((t) => monthOf(t.date)));
  const baseline = prevMonths.filter((mo) => withData.has(mo));

  if (baseline.length) {
    const thisMonth = new Map(monthSummary(txs, month).byCategory.map((c) => [c.category, c.amount]));
    const avg = new Map<string, number>();
    for (const mo of baseline) {
      for (const c of monthSummary(txs, mo).byCategory) avg.set(c.category, (avg.get(c.category) ?? 0) + c.amount / baseline.length);
    }
    const deltas: Insight[] = [];
    for (const cat of new Set([...thisMonth.keys(), ...avg.keys()])) {
      const amount = thisMonth.get(cat) ?? 0;
      const average = Math.round((avg.get(cat) ?? 0) * 100) / 100;
      if (average < 30 && amount < 30) continue;
      if (average <= 0) continue;
      const change = (amount - average) / average;
      if (inProgress && change < 0) continue;
      if (Math.abs(change) >= 0.25 && Math.abs(amount - average) >= 30) {
        deltas.push({ kind: change > 0 ? "category-up" : "category-down", category: cat, amount, average, change });
      }
    }
    deltas.sort((a, b) => Math.abs((b as { change: number }).change) - Math.abs((a as { change: number }).change));
    out.push(...deltas.slice(0, 2));
  }

  if (series.income > 0) {
    out.push({ kind: "savings-rate", rate: series.net / series.income, saved: series.net });
  }

  let biggest: { merchant: string; amount: number } | null = null;
  for (const t of txs) {
    if (t.kind !== "gasto" || monthOf(t.date) !== month) continue;
    const amount = -toEur(cashDelta(t));
    if (amount > 0 && (!biggest || amount > biggest.amount)) biggest = { merchant: merchantOf(t) || t.category, amount };
  }
  if (biggest) out.push({ kind: "biggest", ...biggest });
  return out.slice(0, 3);
}

export interface Subscription {
  merchant: string;
  monthly: number;
  months: number;
  last: string;
}

/**
 * Cargos recurrentes: mismo comercio, en ≥2 meses distintos, como mucho ~1 cargo al mes,
 * importes parecidos (±15 % de la mediana) y con un cargo en los últimos 45 días de datos.
 */
export function detectSubscriptions(txs: readonly Tx[]): Subscription[] {
  const groups = new Map<string, Tx[]>();
  let latest = "";
  for (const t of txs) {
    if (t.date > latest) latest = t.date;
    if (t.kind !== "gasto" || !cashDelta(t).lt(0)) continue;
    const key = normName(merchantOf(t));
    if (!key) continue;
    const g = groups.get(key) ?? [];
    g.push(t);
    groups.set(key, g);
  }
  if (!latest) return [];
  const cutoff = new Date(Date.parse(`${latest}T00:00:00Z`) - 45 * 86_400_000).toISOString().slice(0, 10);
  const out: Subscription[] = [];
  for (const [merchant, items] of groups) {
    const months = new Set(items.map((t) => monthOf(t.date)));
    if (months.size < 2 || items.length > months.size + 1) continue;
    const amounts = items.map((t) => cashDelta(t).abs()).sort((a, b) => a.cmp(b));
    const median = amounts[Math.floor(amounts.length / 2)];
    const tol = median.times("0.15");
    if (!amounts.every((a) => a.minus(median).abs().lte(tol))) continue;
    const last = items.reduce((m, t) => (t.date > m ? t.date : m), "");
    if (last < cutoff) continue;
    out.push({ merchant, monthly: toEur(median), months: months.size, last });
  }
  return out.sort((a, b) => b.monthly - a.monthly);
}

export interface PositionView {
  symbol: string;
  name: string;
  shares: string;
  cost: number;
  avgPrice: number;
  price: number | null;
  priceUpdated: string | null;
  value: number | null;
  pnl: number | null;
}

export interface PortfolioView {
  positions: PositionView[];
  totalCost: number;
  totalValue: number | null;
  pnl: number | null;
  realized: number;
  xirr: number | null;
  warnings: string[];
}

export function portfolioView(txs: readonly Tx[], prices: readonly PriceEntry[], today = new Date()): PortfolioView {
  const ledger = buildLedger(txs.filter((t) => t.symbol));
  const priceMap = new Map(prices.map((p) => [p.symbol, p]));
  let totalCost = ZERO;
  let totalValue = ZERO;
  let allPriced = true;
  const positions: PositionView[] = ledger.positions.map((p) => {
    const pe = priceMap.get(p.symbol);
    const value = pe ? p.shares.times(big(pe.price)).round(2) : null;
    totalCost = totalCost.plus(p.cost);
    if (value) totalValue = totalValue.plus(value);
    else allPriced = false;
    return {
      symbol: p.symbol,
      name: p.name,
      shares: p.shares.toFixed(),
      cost: toEur(p.cost),
      avgPrice: toEur(p.cost.div(p.shares)),
      price: pe ? Number(pe.price) : null,
      priceUpdated: pe?.updatedAt ?? null,
      value: value ? toEur(value) : null,
      pnl: value ? toEur(value.minus(p.cost.round(2))) : null,
    };
  });
  const realized = ledger.sales.reduce((a, s) => a.plus(s.gain), ZERO);
  let rate: number | null = null;
  if (allPriced && ledger.positions.length) {
    // Rentabilidad anualizada solo con al menos un año de historial
    rate = xirr([...ledger.cashflows, { date: today.toISOString().slice(0, 10), amount: totalValue }], 1);
  }
  return {
    positions: positions.sort((a, b) => b.cost - a.cost),
    totalCost: toEur(totalCost),
    totalValue: allPriced && positions.length ? toEur(totalValue) : null,
    pnl: allPriced && positions.length ? toEur(totalValue.minus(totalCost.round(2))) : null,
    realized: toEur(realized),
    xirr: rate,
    warnings: ledger.warnings,
  };
}

export interface YearFigures {
  interest: Big;
  interestWithholding: Big;
  dividends: Big;
  dividendsWithholding: Big;
  gains: Big;
  losses: Big;
  blockedLosses: Big;
  sales: (Sale & { blocked: boolean })[];
  warnings: string[];
}

/** Cifras fiscales de un ejercicio con importes exactos (base para la Renta y para el simulador). */
export function yearFigures(txs: readonly Tx[], year: number): YearFigures {
  const until = `${year + 1}-01-01`;
  const upTo = txs.filter((t) => t.date < until);
  const inYear = upTo.filter((t) => t.date.startsWith(`${year}-`));
  // Por operación (no por categoría, que el usuario puede cambiar), venga del banco que venga
  const pick = (op: Tx["op"]) => inYear.filter((t) => t.op === op);
  const interestRows = pick("interest");
  const dividendRows = pick("dividend");
  const gross = (rows: Tx[]) => rows.reduce((a, t) => a.plus(big(t.amount)), ZERO);
  const withheld = (rows: Tx[]) => rows.reduce((a, t) => a.plus(big(t.tax).abs()), ZERO);
  // Retenciones que el banco cobra en un movimiento aparte (lo habitual en los intereses de una cuenta)
  const separateWithholding = pick("withholding").reduce((a, t) => a.plus(cashDelta(t).abs()), ZERO);

  // El ledger necesita todo el histórico anterior (FIFO), pero años posteriores no influyen
  const ledger = buildLedger(upTo.filter((t) => t.symbol));
  // Las compras posteriores (hasta 2 meses) también bloquean la pérdida: hacen falta todas
  const allBuys = buildLedger(txs.filter((t) => t.symbol)).buys;
  let gains = ZERO;
  let losses = ZERO;
  let blocked = ZERO;
  const sales: YearFigures["sales"] = [];
  for (const s of ledger.sales) {
    if (!s.date.startsWith(`${year}-`)) continue;
    const isBlocked = isLossBlocked(s, allBuys);
    if (s.gain.gte(0)) gains = gains.plus(s.gain);
    else if (isBlocked) blocked = blocked.minus(s.gain);
    else losses = losses.minus(s.gain);
    sales.push({ ...s, blocked: isBlocked });
  }
  return {
    interest: gross(interestRows),
    interestWithholding: withheld(interestRows).plus(separateWithholding),
    dividends: gross(dividendRows),
    dividendsWithholding: withheld(dividendRows),
    gains,
    losses,
    blockedLosses: blocked,
    sales,
    warnings: ledger.warnings,
  };
}

export const savingsPartsOf = (f: YearFigures): SavingsParts => ({
  rcm: f.interest.plus(f.dividends),
  gains: f.gains.minus(f.losses),
});

export interface TaxReport {
  year: number;
  interest: number;
  interestWithholding: number;
  dividends: number;
  dividendsWithholding: number;
  gains: number;
  losses: number;
  blockedLosses: number;
  net: number;
  /** Estimación de la cuota del ahorro */
  base: number;
  tax: number;
  withholding: number;
  toPay: number; // cuota - retenciones (negativo = a devolver por esta parte)
  marginalRate: number;
  toNextBracket: number | null;
  pendingLosses: number;
  sales: {
    id: string;
    date: string;
    name: string;
    symbol: string;
    shares: string;
    proceeds: number;
    costBasis: number;
    gain: number;
    blocked: boolean;
  }[];
  warnings: string[];
}

export function taxReport(txs: readonly Tx[], year: number): TaxReport {
  const f = yearFigures(txs, year);
  const sb = savingsBase(savingsPartsOf(f));
  const tax = savingsTax(sb.base);
  const withholding = f.interestWithholding.plus(f.dividendsWithholding);
  const m = marginal(sb.base);
  return {
    year,
    interest: toEur(f.interest),
    interestWithholding: toEur(f.interestWithholding),
    dividends: toEur(f.dividends),
    dividendsWithholding: toEur(f.dividendsWithholding),
    gains: toEur(f.gains),
    losses: toEur(f.losses),
    blockedLosses: toEur(f.blockedLosses),
    net: toEur(f.gains.minus(f.losses)),
    base: toEur(sb.base),
    tax: toEur(tax),
    withholding: toEur(withholding),
    toPay: toEur(tax.minus(withholding)),
    marginalRate: m.rate,
    toNextBracket: m.toNext,
    pendingLosses: toEur(sb.pendingLosses),
    sales: f.sales.map((s) => ({
      id: s.id,
      date: s.date,
      name: s.name,
      symbol: s.symbol,
      shares: s.shares.toFixed(),
      proceeds: toEur(s.proceeds),
      costBasis: toEur(s.costBasis),
      gain: toEur(s.gain),
      blocked: s.blocked,
    })),
    warnings: f.warnings,
  };
}
