/**
 * Planes de inversión: «X € al mes en [valor], el día N». Cuadre apunta cada compra él solo como «estimada»
 * (con el precio de ese día) y, al importar el CSV del bróker, la sustituye por la real.
 *
 * - Cada ejecución se identifica por plan y fecha programada (`plan:<id>:<AAAA-MM-DD>`): repetir el cálculo,
 *   abrir la app dos veces o importar dos veces no duplica nada.
 * - Un plan guarda tramos [desde, hasta] con su importe y su día. Pausar cierra el tramo; reanudar abre otro;
 *   editar cierra el actual y abre uno nuevo desde hoy. Así lo pasado nunca cambia.
 * - `closed`: ejecuciones resueltas sin estimación (ya había una compra real que casa, o la descartaste).
 *   `disputed`: estimadas que no casaron con un CSV que cubría su fecha: esperan tu decisión.
 */
import { addDaysIso, daysBetweenIso } from "../market/dates";
import { isoDate, isoDateTime, text } from "../market/schema";
import { ISIN_RE } from "../market/types";
import { isDemoSymbol } from "../demo";
import { Big, DECIMAL_RE, big, cashDelta } from "../money";
import type { AppData, RawTx, Tx } from "../types";
import { occurrences } from "./calendar";

export const PLAN_SOURCE = "plan";
/** Compra que apuntas tú desde el buscador («Apuntar una compra»): estimada hasta que llegue la real. */
export const MANUAL_SOURCE = "manual";
export const MAX_PLANS = 50;
const MAX_SEGMENTS = 100;
const MAX_KEYS = 600;
/** Una compra real casa con la estimada si es del mismo valor, del mismo importe y a ±5 días. */
export const MATCH_DAYS = 5;
export const MAX_AMOUNT = 1_000_000;
const PLAN_ID_RE = /^[a-z0-9-]{4,40}$/;
const DEFAULT_ACCOUNT = "Trade Republic";

export interface PlanSegment {
  from: string; // AAAA-MM-DD, incluido
  to: string | null; // incluido; null = sigue activo
  amount: string; // euros, decimal exacto
  day: number; // 1-31
}

export interface InvestmentPlan {
  id: string;
  isin: string;
  name: string;
  account: string; // cuenta en la que se apuntan las compras (la de tus compras de ese valor)
  amount: string; // importe y día actuales (los del tramo abierto, o los que tendrá al reanudar)
  day: number;
  segments: PlanSegment[];
  closed: string[];
  disputed: string[];
  createdAt: string;
  deletedAt: string | null;
}

export interface PlanRun {
  planId: string;
  key: string; // fecha programada
  date: string; // fecha real de la compra (día hábil)
  amount: string;
  day: number;
  isin: string;
  name: string;
  account: string;
}

export class PlanError extends Error {}

export const runTxId = (planId: string, key: string) => `${PLAN_SOURCE}:${planId}:${key}`;
export const isEstimated = (t: Pick<Tx, "source">) => t.source === PLAN_SOURCE || t.source === MANUAL_SOURCE;
/** «plan:<id>:<fecha>» → partes (null si el id no es de un plan). */
export function parseRunTxId(id: string): { planId: string; key: string } | null {
  const m = /^plan:([a-z0-9-]{4,40}):(\d{4}-\d{2}-\d{2})$/.exec(id);
  return m ? { planId: m[1], key: m[2] } : null;
}

export const isActive = (p: InvestmentPlan) => !p.deletedAt && p.segments.length > 0 && p.segments[p.segments.length - 1].to === null;
export const isPaused = (p: InvestmentPlan) => !p.deletedAt && !isActive(p);

// ---------- Validación ----------

/** Importe de un plan: euros con hasta 2 decimales, de 1 € a 1 000 000 €. */
export function validAmount(v: string): string | null {
  const s = v.trim().replace(",", ".");
  if (!DECIMAL_RE.test(s) || /\.\d{3,}$/.test(s)) return null;
  const b = big(s);
  return b.gte(1) && b.lte(MAX_AMOUNT) ? b.toFixed(2) : null;
}
const validDay = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 31 ? v : null);

function readSegment(raw: unknown): PlanSegment | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const from = isoDate(r.from);
  const to = r.to === null ? null : isoDate(r.to);
  const amount = typeof r.amount === "string" ? validAmount(r.amount) : null;
  const day = validDay(r.day);
  if (!from || (r.to !== null && !to) || !amount || !day || (to && to < from)) return null;
  return { from, to, amount, day };
}

const keyList = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.slice(-MAX_KEYS).map(isoDate).filter((d): d is string => !!d))] : [];

/** Planes de una copia o del almacenamiento: lo que no es válido se descarta (nunca rompe la carga). */
export function readPlans(raw: unknown): InvestmentPlan[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: InvestmentPlan[] = [];
  for (const p of raw.slice(0, MAX_PLANS)) {
    if (typeof p !== "object" || p === null) continue;
    const r = p as Record<string, unknown>;
    const id = typeof r.id === "string" && PLAN_ID_RE.test(r.id) ? r.id : null;
    const isin = typeof r.isin === "string" && ISIN_RE.test(r.isin) && !isDemoSymbol(r.isin) ? r.isin : null;
    const amount = typeof r.amount === "string" ? validAmount(r.amount) : null;
    const day = validDay(r.day);
    const createdAt = isoDateTime(r.createdAt);
    const deletedAt = r.deletedAt === null || r.deletedAt === undefined ? null : isoDateTime(r.deletedAt);
    const segments = Array.isArray(r.segments) ? r.segments.slice(-MAX_SEGMENTS).map(readSegment) : [];
    if (!id || seen.has(id) || !isin || !amount || !day || !createdAt || (r.deletedAt && !deletedAt)) continue;
    // Sin tramos solo puede estar un plan pausado antes de empezar
    if (segments.some((s) => !s)) continue;
    const segs = segments as PlanSegment[];
    // Solo el último tramo puede seguir abierto, y en orden
    if (segs.slice(0, -1).some((s) => s.to === null) || segs.some((s, i) => i > 0 && s.from < segs[i - 1].from)) continue;
    seen.add(id);
    out.push({
      id,
      isin,
      name: text(r.name, 120) || isin,
      account: text(r.account, 80) || DEFAULT_ACCOUNT,
      amount,
      day,
      segments: segs,
      closed: keyList(r.closed),
      disputed: keyList(r.disputed),
      createdAt,
      deletedAt,
    });
  }
  return out;
}

// ---------- Crear, editar, pausar, reanudar y borrar ----------

const withPlans = (data: AppData, plans: InvestmentPlan[]): AppData => ({ ...data, plans });
function update(data: AppData, id: string, fn: (p: InvestmentPlan) => InvestmentPlan): AppData {
  const p = data.plans.find((x) => x.id === id);
  if (!p || p.deletedAt) throw new PlanError("Ese plan ya no existe.");
  return withPlans(data, data.plans.map((x) => (x.id === id ? fn(x) : x)));
}

/** Cuenta de tus compras de ese valor (la más reciente), para que las estimadas vayan a la misma. */
function accountFor(data: AppData, isin: string): string {
  const buys = data.transactions.filter((t) => t.symbol === isin && t.op === "buy" && !isEstimated(t));
  return buys.length ? buys.reduce((a, b) => (b.ts > a.ts ? b : a)).account : DEFAULT_ACCOUNT;
}

export interface PlanInput {
  isin: string;
  name: string;
  amount: string;
  day: number;
  start: string; // primer día en que puede ejecutarse
}

export function createPlan(data: AppData, input: PlanInput, now: Date, id: string): AppData {
  if (data.plans.filter((p) => !p.deletedAt).length >= MAX_PLANS) throw new PlanError(`Como mucho ${MAX_PLANS} planes.`);
  if (!PLAN_ID_RE.test(id) || data.plans.some((p) => p.id === id)) throw new PlanError("Identificador de plan no válido.");
  if (!ISIN_RE.test(input.isin) || isDemoSymbol(input.isin)) throw new PlanError("Elige un valor con su ISIN.");
  const amount = validAmount(input.amount);
  if (!amount) throw new PlanError("El importe tiene que estar entre 1 € y 1.000.000 €, con dos decimales como mucho.");
  const day = validDay(input.day);
  if (!day) throw new PlanError("El día tiene que estar entre 1 y 31.");
  const start = isoDate(input.start);
  if (!start) throw new PlanError("Fecha de inicio no válida.");
  const plan: InvestmentPlan = {
    id,
    isin: input.isin,
    name: text(input.name, 120) || input.isin,
    account: accountFor(data, input.isin),
    amount,
    day,
    segments: [{ from: start, to: null, amount, day }],
    closed: [],
    disputed: [],
    createdAt: now.toISOString(),
    deletedAt: null,
  };
  return withPlans(data, [...data.plans, plan]);
}

/** Cambiar importe o día: desde hoy. Lo ya ejecutado no se toca. */
export function editPlan(data: AppData, id: string, changes: { amount: string; day: number }, today: string): AppData {
  const amount = validAmount(changes.amount);
  if (!amount) throw new PlanError("El importe tiene que estar entre 1 € y 1.000.000 €, con dos decimales como mucho.");
  const day = validDay(changes.day);
  if (!day) throw new PlanError("El día tiene que estar entre 1 y 31.");
  return update(data, id, (p) => {
    if (p.amount === amount && p.day === day) return p;
    if (!isActive(p)) return { ...p, amount, day }; // en pausa: se usará al reanudar
    const segs = [...p.segments];
    const open = segs[segs.length - 1];
    if (open.from >= today) segs[segs.length - 1] = { ...open, amount, day }; // aún no ha empezado
    else {
      segs[segs.length - 1] = { ...open, to: addDaysIso(today, -1) };
      segs.push({ from: today, to: null, amount, day });
    }
    return { ...p, amount, day, segments: segs.slice(-MAX_SEGMENTS) };
  });
}

/** Pausar: la ejecución de hoy aún cuenta; desde mañana, nada. */
export function pausePlan(data: AppData, id: string, today: string): AppData {
  return update(data, id, (p) => {
    if (!isActive(p)) return p;
    const segs = [...p.segments];
    const open = segs[segs.length - 1];
    if (open.from > today) segs.pop(); // ni había empezado: sin tramos hasta que se reanude
    else segs[segs.length - 1] = { ...open, to: today };
    return { ...p, segments: segs };
  });
}

/** Reanudar: desde hoy, con el importe y el día actuales. Lo que tocaba durante la pausa no se recupera. */
export function resumePlan(data: AppData, id: string, today: string): AppData {
  return update(data, id, (p) => {
    if (isActive(p)) return p;
    const segs = [...p.segments];
    const last = segs[segs.length - 1];
    if (last && last.to !== null && last.to >= today && last.amount === p.amount && last.day === p.day) segs[segs.length - 1] = { ...last, to: null };
    else segs.push({ from: today, to: null, amount: p.amount, day: p.day });
    return { ...p, segments: segs.slice(-MAX_SEGMENTS) };
  });
}

/**
 * Borrar: no se apuntan más compras. Las ya apuntadas se quedan (son historia y se cuadrarán con tu CSV);
 * las que esperaban precio se descartan. El plan se conserva oculto mientras tenga algo que decidir.
 */
export function deletePlan(data: AppData, id: string, today: string, now: Date): AppData {
  const pending = dueRuns(data, today).due.filter((r) => r.planId === id).map((r) => r.key);
  return update(data, id, (p) => {
    const segs = p.segments.map((s, i) => (i === p.segments.length - 1 && s.to === null ? { ...s, to: s.from > today ? s.from : today } : s));
    return { ...p, segments: segs, closed: [...new Set([...p.closed, ...pending])].slice(-MAX_KEYS), deletedAt: now.toISOString() };
  });
}

// ---------- Qué toca ejecutar ----------

/** Todas las ejecuciones de un plan hasta hoy (incluido), una por fecha programada. */
export function planRuns(p: InvestmentPlan, today: string): PlanRun[] {
  const byKey = new Map<string, PlanRun>();
  for (const s of p.segments) {
    const to = s.to && s.to < today ? s.to : today;
    for (const o of occurrences(s.day, s.from, to)) {
      byKey.set(o.key, { planId: p.id, key: o.key, date: o.date, amount: s.amount, day: s.day, isin: p.isin, name: p.name, account: p.account });
    }
  }
  return [...byKey.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Siguiente compra programada (fecha real), si el plan está activo. */
export function nextRun(p: InvestmentPlan, today: string): string | null {
  if (!isActive(p)) return null;
  const open = p.segments[p.segments.length - 1];
  const from = open.from > today ? open.from : today;
  const done = new Set(p.closed);
  return occurrences(p.day, from, addDaysIso(from, 70)).find((o) => !done.has(o.key))?.date ?? null;
}

const sameAmount = (t: Pick<Tx, "amount" | "fee" | "tax">, amount: string) => {
  const a = big(amount);
  return big(t.amount).abs().eq(a) || cashDelta(t).abs().eq(a);
};

/** Compras reales (no estimadas) que pueden ser la de una ejecución: mismo valor e importe, a ±5 días. */
export function matchingBuys(txs: readonly Tx[], run: Pick<PlanRun, "isin" | "date" | "amount">, claimed: ReadonlySet<string> = new Set()): Tx[] {
  return txs
    .filter(
      (t) =>
        t.op === "buy" &&
        t.symbol === run.isin &&
        !isEstimated(t) &&
        !claimed.has(t.id) &&
        Math.abs(daysBetweenIso(t.date, run.date)) <= MATCH_DAYS &&
        sameAmount(t, run.amount),
    )
    .sort((a, b) => Math.abs(daysBetweenIso(a.date, run.date)) - Math.abs(daysBetweenIso(b.date, run.date)) || (a.id < b.id ? -1 : 1));
}

/**
 * Lo que toca hoy: `due` son ejecuciones sin apuntar (necesitan el precio de su día); `covered`, las que ya
 * tienen una compra real que casa (basta con darlas por resueltas, sin estimar nada).
 */
export function dueRuns(data: AppData, today: string): { due: PlanRun[]; covered: PlanRun[] } {
  const ids = new Set(data.transactions.map((t) => t.id));
  const claimed = new Set<string>();
  const due: PlanRun[] = [];
  const covered: PlanRun[] = [];
  for (const p of data.plans) {
    const closed = new Set(p.closed);
    for (const r of planRuns(p, today)) {
      if (closed.has(r.key) || ids.has(runTxId(p.id, r.key))) continue;
      const real = matchingBuys(data.transactions, r, claimed)[0];
      if (real) {
        claimed.add(real.id);
        covered.push(r);
      } else due.push(r);
    }
  }
  return { due, covered };
}

/** Da por resueltas ejecuciones (cuadradas con una compra real o descartadas): no se volverán a apuntar. */
export function closeRuns(data: AppData, runs: readonly Pick<PlanRun, "planId" | "key">[]): AppData {
  if (!runs.length) return data;
  return withPlans(
    data,
    data.plans.map((p) => {
      const keys = runs.filter((r) => r.planId === p.id).map((r) => r.key);
      return keys.length ? { ...p, closed: [...new Set([...p.closed, ...keys])].slice(-MAX_KEYS), disputed: p.disputed.filter((k) => !keys.includes(k)) } : p;
    }),
  );
}

// ---------- Compras estimadas ----------

const SHARES_DP = 6;

/** La compra estimada de una ejecución, con el precio en euros de ese día. */
export function estimateTx(run: PlanRun, priceEur: string, opts: { assetClass?: string; manual?: boolean } = {}): RawTx {
  const price = big(priceEur);
  if (!price.gt(0)) throw new PlanError("Precio no válido.");
  const amount = big(run.amount);
  const shares = amount.div(price).round(SHARES_DP, Big.roundHalfUp);
  if (!shares.gt(0)) throw new PlanError("Con ese precio no sale ninguna acción.");
  return {
    id: runTxId(run.planId, run.key),
    source: PLAN_SOURCE,
    account: run.account,
    ts: `${run.date}T09:00:00.000Z`,
    date: run.date,
    op: "buy",
    recurring: true,
    sourceType: "Plan de inversión (estimada)",
    name: run.name,
    description: opts.manual ? "Compra estimada de tu plan, con el precio que pusiste" : "Compra estimada de tu plan, con el precio de ese día",
    amount: amount.times(-1).toFixed(2),
    fee: null,
    tax: null,
    currency: "EUR",
    balance: null,
    symbol: run.isin,
    shares: shares.toFixed(),
    price: price.round(10).toFixed(),
    assetClass: opts.assetClass ?? "",
    counterpartyName: "",
    counterpartyIban: "",
    mccCode: "",
  };
}

// ---------- Compras apuntadas a mano ----------

export interface ManualBuyInput {
  isin: string;
  name: string;
  date: string;
  amount: string; // euros invertidos
  price: string; // precio por acción en euros
}

/** Compra que apuntas tú (desde el buscador): estimada hasta que el CSV del bróker traiga la real. */
export function manualBuyTx(data: AppData, input: ManualBuyInput, id: string, today: string): RawTx {
  if (!/^[a-f0-9]{10}$/.test(id)) throw new PlanError("Identificador no válido.");
  if (!ISIN_RE.test(input.isin) || isDemoSymbol(input.isin)) throw new PlanError("Ese valor no tiene ISIN: no se puede apuntar.");
  const amount = validAmount(input.amount);
  if (!amount) throw new PlanError("El importe tiene que estar entre 1 € y 1.000.000 €, con dos decimales como mucho.");
  const date = isoDate(input.date);
  if (!date || date > today || daysBetweenIso(date, today) > 366) throw new PlanError("La fecha tiene que ser de este último año y no futura.");
  const p = input.price.trim().replace(",", ".");
  if (!DECIMAL_RE.test(p) || !big(p).gt(0) || big(p).gt(10_000_000)) throw new PlanError("Escribe el precio por acción en euros.");
  const run: PlanRun = { planId: "manual", key: date, date, amount, day: 1, isin: input.isin, name: text(input.name, 120) || input.isin, account: accountFor(data, input.isin) };
  const base = estimateTx(run, p);
  return {
    ...base,
    id: `${MANUAL_SOURCE}:${id}`,
    source: MANUAL_SOURCE,
    ts: `${date}T12:00:00.000Z`,
    recurring: false,
    sourceType: "Compra apuntada a mano (estimada)",
    description: "Apuntada a mano, con el precio que pusiste",
  };
}

/** Quitar una compra estimada: la de un plan no se volverá a apuntar; la tuya, simplemente se borra. */
export function removeEstimate(data: AppData, txId: string): AppData {
  const ref = parseRunTxId(txId);
  if (ref) return resolveDispute(data, ref.planId, ref.key, "drop");
  const t = data.transactions.find((x) => x.id === txId);
  if (!t || t.source !== MANUAL_SOURCE) throw new PlanError("Solo se pueden quitar compras estimadas.");
  return { ...data, transactions: data.transactions.filter((x) => x.id !== txId) };
}

// ---------- Cuadre con el CSV ----------

export interface Reconciled {
  data: AppData;
  /** Estimadas sustituidas por la compra real. */
  replaced: number;
  /** Estimadas que no casan con nada de un archivo que cubría su fecha. */
  disputed: { planId: string; key: string; txId: string }[];
  /** Compras apuntadas a mano que no casan con nada del archivo (siguen como estimadas). */
  manualUnmatched: string[];
}

/**
 * Tras importar: cada estimada que tiene su compra real (mismo valor, importe, ±5 días) se quita y la real
 * queda como la buena. Las que no casan y cuya fecha cubría el archivo importado se marcan para que decidas.
 */
export function reconcile(data: AppData, covered: readonly { account: string; from: string; to: string }[]): Reconciled {
  const estimates = data.transactions.filter(isEstimated);
  if (!estimates.length) return { data, replaced: 0, disputed: [], manualUnmatched: [] };
  const claimed = new Set<string>();
  const drop = new Set<string>();
  const closeKeys: { planId: string; key: string }[] = [];
  const dispute: { planId: string; key: string; txId: string }[] = [];
  const manualUnmatched: string[] = [];
  for (const e of [...estimates].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const ref = parseRunTxId(e.id);
    const manual = e.source === MANUAL_SOURCE;
    if (!ref && !manual) continue;
    const real = matchingBuys(data.transactions, { isin: e.symbol, date: e.date, amount: big(e.amount).abs().toFixed(2) }, claimed)[0];
    const inFile = covered.some((c) => c.account === e.account && e.date >= c.from && e.date <= c.to);
    if (real) {
      claimed.add(real.id);
      drop.add(e.id);
      if (ref) closeKeys.push(ref);
    } else if (inFile) {
      if (ref) dispute.push({ ...ref, txId: e.id });
      else manualUnmatched.push(e.id);
    }
  }
  let next: AppData = drop.size ? { ...data, transactions: data.transactions.filter((t) => !drop.has(t.id)) } : data;
  next = closeRuns(next, closeKeys);
  if (dispute.length) {
    next = withPlans(
      next,
      next.plans.map((p) => {
        const keys = dispute.filter((d) => d.planId === p.id).map((d) => d.key);
        return keys.length ? { ...p, disputed: [...new Set([...p.disputed, ...keys])].slice(-MAX_KEYS) } : p;
      }),
    );
  }
  const already = new Set(data.plans.flatMap((p) => p.disputed.map((k) => `${p.id}:${k}`)));
  return { data: next, replaced: drop.size, disputed: dispute.filter((d) => !already.has(`${d.planId}:${d.key}`)), manualUnmatched };
}

/** Lo que decides sobre una estimada que no casó: dejarla, quitarla (no se hizo) o decir cuál es la real. */
export function resolveDispute(data: AppData, planId: string, key: string, decision: "keep" | "drop" | { realTxId: string }): AppData {
  const p = data.plans.find((x) => x.id === planId);
  if (!p) throw new PlanError("Ese plan ya no existe.");
  const txId = runTxId(planId, key);
  if (decision === "keep") return withPlans(data, data.plans.map((x) => (x.id === planId ? { ...x, disputed: x.disputed.filter((k) => k !== key) } : x)));
  if (typeof decision === "object") {
    const real = data.transactions.find((t) => t.id === decision.realTxId);
    if (!real || real.op !== "buy" || real.symbol !== p.isin || isEstimated(real)) throw new PlanError("Esa compra no es de este valor.");
  }
  return closeRuns({ ...data, transactions: data.transactions.filter((t) => t.id !== txId) }, [{ planId, key }]);
}

/** Compras reales cercanas para una estimada en disputa (mismo valor, ±10 días, cualquier importe). */
export function disputeCandidates(data: AppData, planId: string, key: string): Tx[] {
  const est = data.transactions.find((t) => t.id === runTxId(planId, key));
  const p = data.plans.find((x) => x.id === planId);
  if (!est || !p) return [];
  return data.transactions
    .filter((t) => t.op === "buy" && t.symbol === p.isin && !isEstimated(t) && Math.abs(daysBetweenIso(t.date, est.date)) <= 10)
    .sort((a, b) => Math.abs(daysBetweenIso(a.date, est.date)) - Math.abs(daysBetweenIso(b.date, est.date)))
    .slice(0, 5);
}
