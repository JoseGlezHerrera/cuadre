/** Operaciones puras sobre AppData: importar, reclasificar, editar, copia de seguridad. */
import { ALL_CATEGORIES, categoriesFor, classify, isOwnCounterparty, merchantOf, normIban, normName } from "./categorize";
import { DEMO_ACCOUNT, DEMO_OWN_IBAN, DEMO_RULES, DEMO_SOURCE, demoPrices, demoTransactions, isDemoId } from "./demo";
import { TR_ACCOUNT, TR_SOURCE, fromTrRow, type TrRow } from "./import/tr";
import type { ImportParse } from "./import/types";
import { DECIMAL_RE, big, cashDelta } from "./money";
import { readMarketSettings } from "./market/settings";
import { MANUAL_SOURCE, PLAN_SOURCE, readPlans } from "./plans/plans";
import { readAccountPrefs } from "./reminders";
import {
  DEFAULT_SELL_FEE,
  emptyData,
  isOp,
  type AppData,
  type DateOrder,
  type ImportProfile,
  type Kind,
  type PriceEntry,
  type ProfileColumns,
  type RawTx,
  type Rule,
  type Settings,
  type Tx,
} from "./types";

export interface ImportOutcome {
  data: AppData;
  inserted: number;
  skipped: number;
}

function applyClassification(raw: RawTx, prev: Pick<Tx, "category" | "categoryLocked"> | null, s: Settings, rules: Rule[]): Tx {
  const c = classify(raw, s, rules);
  const keepLocked = !!prev?.categoryLocked && categoriesFor(c.kind).includes(prev.category);
  return {
    ...raw,
    kind: c.kind,
    category: keepLocked ? prev!.category : c.category,
    categoryLocked: keepLocked,
  };
}

const byTs = (a: Tx, b: Tx) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : a.id < b.id ? 1 : -1);

// ---------- Traspasos entre tus cuentas ----------

const LINK_DAYS = 4;
const isTransfer = (t: Pick<Tx, "op">) => t.op === "transfer_in" || t.op === "transfer_out";
const dayNumber = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 86_400_000;

/**
 * Con varios bancos, mover dinero de uno a otro aparece dos veces: sale de una cuenta y entra en otra.
 * Si un lado ya es «interno» (su contraparte es una cuenta tuya) y en otra de tus cuentas hay una
 * transferencia del importe contrario en los días cercanos, el otro lado también es interno: no es ni
 * gasto ni ingreso. Solo se emparejan transferencias (nunca pagos con tarjeta ni recibos), una con una,
 * y lo que hayas categorizado a mano se respeta.
 */
function linkedTransfers(txs: readonly Tx[]): Set<string> {
  const anchors = txs.filter((t) => t.kind === "interno" && isTransfer(t));
  if (!anchors.length) return new Set();
  const byAmount = new Map<string, Tx[]>();
  for (const t of txs) {
    if (t.kind === "interno" || t.categoryLocked || !(isTransfer(t) || t.op === "other")) continue;
    const key = cashDelta(t).toFixed();
    const list = byAmount.get(key);
    if (list) list.push(t);
    else byAmount.set(key, [t]);
  }
  const linked = new Set<string>();
  for (const a of anchors) {
    const candidates = byAmount.get(cashDelta(a).times(-1).toFixed());
    if (!candidates) continue;
    const day = dayNumber(a.date);
    let best: Tx | null = null;
    let bestScore = Infinity;
    for (const c of candidates) {
      if (c.account === a.account || linked.has(c.id)) continue;
      const gap = Math.abs(dayNumber(c.date) - day);
      if (gap > LINK_DAYS) continue;
      const score = gap * 2 + (isTransfer(c) ? 0 : 1); // a igual distancia, mejor una transferencia
      if (score < bestScore) {
        best = c;
        bestScore = score;
      }
    }
    if (best) linked.add(best.id);
  }
  return linked;
}

function withTransferLinks(txs: Tx[]): Tx[] {
  const linked = linkedTransfers(txs);
  if (!linked.size) return txs;
  return txs.map((t) => (linked.has(t.id) ? { ...t, kind: "interno" as const, category: "Interno" } : t));
}

// Extractos bancarios (todo menos Trade Republic y la demo): sus ids salen del contenido, y cada formato
// de un mismo banco (el Excel y la Norma 43 de CaixaBank) usa campos distintos
const isStatement = (t: Pick<RawTx, "source">) => t.source !== TR_SOURCE && t.source !== DEMO_SOURCE && t.source !== PLAN_SOURCE && t.source !== MANUAL_SOURCE;
const statementKey = (t: RawTx) => `${t.account}\u0001${t.date}\u0001${cashDelta(t).toFixed()}`;

/**
 * Añade movimientos nuevos y los clasifica. Lo ya importado se ignora: por id y, en los extractos, también
 * si el mismo movimiento ya llegó con otro formato (misma cuenta, día e importe, contando repeticiones:
 * si ese día hubo dos cafés iguales y ya había uno, entra solo el segundo).
 */
export function importRows(data: AppData, rows: readonly RawTx[]): ImportOutcome {
  const existing = new Set(data.transactions.map((t) => t.id));
  const have = new Map<string, number>();
  for (const t of data.transactions) if (isStatement(t)) have.set(statementKey(t), (have.get(statementKey(t)) ?? 0) + 1);
  const incoming = new Map<string, number>();
  for (const r of rows) if (isStatement(r)) incoming.set(statementKey(r), (incoming.get(statementKey(r)) ?? 0) + 1);
  // Por cada día/importe: cuántos de los que llegan con id nuevo son de verdad nuevos
  const room = new Map<string, number>();
  for (const [k, n] of incoming) room.set(k, Math.max(0, n - (have.get(k) ?? 0)));

  const added: Tx[] = [];
  for (const r of rows) {
    if (existing.has(r.id)) continue;
    if (isStatement(r)) {
      const k = statementKey(r);
      const left = room.get(k) ?? 0;
      if (left <= 0) continue;
      room.set(k, left - 1);
    }
    existing.add(r.id);
    added.push(applyClassification(r, null, data.settings, data.rules));
  }
  if (!added.length) return { data, inserted: 0, skipped: rows.length };
  return {
    data: { ...data, transactions: withTransferLinks([...data.transactions, ...added].sort(byTs)) },
    inserted: added.length,
    skipped: rows.length - added.length,
  };
}

export function reclassifyAll(data: AppData): AppData {
  return {
    ...data,
    transactions: withTransferLinks(data.transactions.map((t) => applyClassification(t, t, data.settings, data.rules))),
  };
}

export interface ImportParsedOutcome extends ImportOutcome {
  ownIbansAdded: string[];
  newAccount: boolean; // primera importación de esta cuenta (ya había otras)
}

/**
 * Importa lo que devuelve un importador: marca como tuyas las cuentas que el archivo identifica (el IBAN
 * del extracto) y, si llega una cuenta nueva, vuelve a pedir que revises cuáles son tuyas.
 */
export function importParsed(data: AppData, parsed: Pick<ImportParse, "rows" | "ownIbans">): ImportParsedOutcome {
  const known = new Set(data.transactions.map((t) => t.account));
  const own = addOwnIbans(data, parsed.ownIbans);
  const out = importRows(own.data, parsed.rows);
  const newAccount = known.size > 0 && out.inserted > 0 && parsed.rows.some((r) => !known.has(r.account));
  const next = newAccount ? { ...out.data, settings: { ...out.data.settings, reviewedAccounts: false } } : out.data;
  return { ...out, data: next, ownIbansAdded: own.added, newAccount };
}

export class DataError extends Error {}

export function setCategory(data: AppData, id: string, category: string, applyToMerchant: boolean): { data: AppData; updated: number } {
  const tx = data.transactions.find((t) => t.id === id);
  if (!tx) throw new DataError("Movimiento no encontrado");
  if (!categoriesFor(tx.kind).includes(category)) throw new DataError("Esa categoría no vale para este movimiento");
  const merchant = normName(merchantOf(tx));
  let rules = data.rules;
  let updated = 0;
  const transactions = data.transactions.map((t) => {
    const sameMerchant = applyToMerchant && !!merchant && t.kind === tx.kind && normName(merchantOf(t)) === merchant;
    if (t.id === id || sameMerchant) {
      updated++;
      return { ...t, category, categoryLocked: true };
    }
    return t;
  });
  if (applyToMerchant && merchant) {
    rules = [...rules.filter((r) => normName(r.pattern) !== merchant || !categoriesFor(tx.kind).includes(r.category)), { pattern: merchant, category }];
  }
  return { data: { ...data, transactions, rules }, updated };
}

export function removeRule(data: AppData, pattern: string, category: string): AppData {
  return { ...data, rules: data.rules.filter((r) => !(r.pattern === pattern && r.category === category)) };
}

export interface Counterparty {
  name: string;
  iban: string;
  count: number;
  own: boolean;
}

/** Contrapartes de transferencias, para que el usuario marque cuáles son cuentas suyas. */
export function transferCounterparties(data: AppData): Counterparty[] {
  const map = new Map<string, Counterparty>();
  for (const t of data.transactions) {
    // Solo transferencias: una domiciliación (recibo) nunca es una cuenta propia
    if (t.op !== "transfer_in" && t.op !== "transfer_out") continue;
    if (!t.counterpartyName && !t.counterpartyIban) continue;
    const key = normIban(t.counterpartyIban) || normName(t.counterpartyName);
    const cp = map.get(key);
    if (cp) cp.count++;
    else {
      map.set(key, {
        name: t.counterpartyName,
        iban: normIban(t.counterpartyIban),
        count: 1,
        own: isOwnCounterparty(t.counterpartyName, t.counterpartyIban, data.settings),
      });
    }
  }
  return [...map.values()].sort((a, b) => Number(b.own) - Number(a.own) || b.count - a.count);
}

/** Marca/desmarca una contraparte como cuenta propia (por IBAN si lo hay; si no, por nombre). */
export function setOwnAccount(data: AppData, cp: { name: string; iban: string }, own: boolean): AppData {
  const iban = normIban(cp.iban);
  const name = normName(cp.name);
  let { ownIbans, ownNames } = data.settings;
  if (own) {
    if (iban) ownIbans = [...new Set([...ownIbans, iban])];
    else if (name) ownNames = [...new Set([...ownNames, name])];
  } else {
    ownIbans = ownIbans.filter((x) => normIban(x) !== iban);
    // Si se desmarca, también se quita por nombre (podría haberse marcado así)
    ownNames = ownNames.filter((x) => normName(x) !== name);
  }
  return reclassifyAll({ ...data, settings: { ...data.settings, ownIbans, ownNames } });
}

/**
 * Cuentas tuyas que trae un archivo (el IBAN del extracto de CaixaBank, por ejemplo): se marcan como
 * propias para que los traspasos con ellas desde otro banco no cuenten como gasto ni como ingreso.
 */
export function addOwnIbans(data: AppData, ibans: readonly string[]): { data: AppData; added: string[] } {
  const known = new Set(data.settings.ownIbans.map(normIban));
  const added = [...new Set(ibans.map(normIban).filter((i) => i && !known.has(i)))];
  if (!added.length) return { data, added };
  const next = { ...data, settings: { ...data.settings, ownIbans: [...data.settings.ownIbans, ...added] } };
  return { data: reclassifyAll(next), added };
}

export function markAccountsReviewed(data: AppData): AppData {
  return { ...data, settings: { ...data.settings, reviewedAccounts: true } };
}

export const MAX_SELL_FEE = 100;

export function validFee(fee: string): string | null {
  const f = fee.trim().replace(",", ".");
  if (!DECIMAL_RE.test(f) || big(f).lt(0) || big(f).gt(MAX_SELL_FEE)) return null;
  return big(f).toFixed();
}

export function setSellFee(data: AppData, fee: string): AppData {
  const f = validFee(fee);
  if (f === null) throw new DataError(`Comisión no válida (entre 0 y ${MAX_SELL_FEE} €)`);
  return { ...data, settings: { ...data.settings, sellFee: f } };
}

export function setPrice(data: AppData, symbol: string, price: string, now = new Date()): AppData {
  const p = price.trim().replace(",", ".");
  if (!DECIMAL_RE.test(p) || !big(p).gt(0)) throw new DataError("Precio no válido");
  if (!data.transactions.some((t) => t.symbol === symbol)) throw new DataError("Activo desconocido");
  // toFixed(): nunca notación exponencial ("1e-8"), que no pasaría la validación al recargar
  const entry: PriceEntry = { symbol, price: big(p).toFixed(), updatedAt: now.toISOString() };
  return { ...data, prices: [...data.prices.filter((x) => x.symbol !== symbol), entry] };
}

// ---------- Formatos de importación guardados ----------

export const MAX_PROFILES = 30;

/** Guarda (o actualiza) un formato. Con más de MAX_PROFILES, se olvida el más antiguo. */
export function saveProfile(data: AppData, profile: ImportProfile): AppData {
  const p = validProfile(profile);
  const others = data.settings.importProfiles.filter((x) => x.id !== p.id);
  const importProfiles = [...others, p].slice(-MAX_PROFILES);
  return { ...data, settings: { ...data.settings, importProfiles } };
}

export function removeProfile(data: AppData, id: string): AppData {
  return { ...data, settings: { ...data.settings, importProfiles: data.settings.importProfiles.filter((p) => p.id !== id) } };
}

// ---------- Copia de seguridad (y datos guardados: se cargan por el mismo camino) ----------

const MAX_TX = 200_000;
const KINDS: Kind[] = ["gasto", "ingreso", "interno", "inversion", "otro"];
const ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SYMBOL_RE = /^[A-Z0-9.]{0,20}$/;
const SOURCE_RE = /^[a-z0-9-]{1,24}$/;
const DATE_ORDERS: DateOrder[] = ["dmy", "mdy", "ymd"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bad = () => new DataError("Copia de seguridad dañada o no válida");
const str = (v: unknown, max: number, re?: RegExp): string => {
  if (typeof v !== "string" || v.length > max || (re && !re.test(v))) throw bad();
  return v;
};
const dec = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  return str(v, 40, DECIMAL_RE);
};
const strArray = (v: unknown, max: number): string[] => {
  if (!Array.isArray(v) || v.length > 1000) throw bad();
  return v.map((x) => str(x, max));
};

/** Valida un formato guardado (de la app, de una copia o de lo que sea). */
export function validProfile(p: unknown): ImportProfile {
  if (!isObj(p) || !isObj(p.columns)) throw bad();
  const c = p.columns;
  const col = (v: unknown, nullable: boolean): number | null => {
    if (v === null && nullable) return null;
    if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 64) return v;
    throw bad();
  };
  const columns: ProfileColumns = {
    date: col(c.date, false)!,
    description: col(c.description, false)!,
    amount: col(c.amount, true),
    debit: col(c.debit, true),
    credit: col(c.credit, true),
    balance: col(c.balance, true),
    currency: col(c.currency, true),
  };
  if (columns.amount === null && (columns.debit === null || columns.credit === null)) throw bad();
  const headerRow = p.headerRow;
  if (typeof headerRow !== "number" || !Number.isInteger(headerRow) || headerRow < -1 || headerRow > 50) throw bad();
  const name = str(p.name, 60).trim();
  if (!name) throw bad();
  if (!DATE_ORDERS.includes(p.dateOrder as DateOrder)) throw bad();
  if (p.decimal !== "," && p.decimal !== ".") throw bad();
  const createdAt = str(p.createdAt, 40);
  if (Number.isNaN(Date.parse(createdAt))) throw bad();
  return {
    id: str(p.id, 80, ID_RE),
    name,
    headerRow,
    columns,
    dateOrder: p.dateOrder as DateOrder,
    decimal: p.decimal,
    createdAt: new Date(createdAt).toISOString(),
  };
}

/** Movimiento guardado → canónico. Los de la v1 (solo Trade Republic) se traducen con el mismo mapeo que al importar. */
function readTx(t: Record<string, unknown>, version: 1 | 2): RawTx {
  const id = str(t.id, 80, ID_RE);
  const ts = str(t.ts, 40);
  if (Number.isNaN(Date.parse(ts))) throw bad();
  const common = {
    id,
    ts: new Date(ts).toISOString(),
    date: str(t.date, 10, DATE_RE),
    assetClass: str(t.assetClass, 32),
    name: str(t.name, 300),
    symbol: str(t.symbol, 20, SYMBOL_RE),
    shares: dec(t.shares),
    price: dec(t.price),
    amount: dec(t.amount),
    fee: dec(t.fee),
    tax: dec(t.tax),
    currency: str(t.currency, 8),
    description: str(t.description, 300),
    counterpartyName: str(t.counterpartyName, 300),
    counterpartyIban: str(t.counterpartyIban, 34),
    mccCode: str(t.mccCode, 4, /^\d{0,4}$/),
  };
  if (version === 1) {
    const legacy: TrRow = { ...common, accountType: str(t.accountType, 32), trCategory: str(t.trCategory, 32), type: str(t.type, 64) };
    return isDemoId(id) ? fromTrRow(legacy, DEMO_SOURCE, DEMO_ACCOUNT) : fromTrRow(legacy, TR_SOURCE, TR_ACCOUNT);
  }
  if (!isOp(t.op)) throw bad();
  return {
    ...common,
    source: str(t.source, 24, SOURCE_RE),
    account: str(t.account, 80),
    op: t.op,
    recurring: t.recurring === true,
    sourceType: str(t.sourceType, 120),
    balance: dec(t.balance),
  };
}

/**
 * Valida una copia de seguridad campo a campo. Nunca confía en el contenido. Acepta la v1 (anterior al
 * importador multibanco) y la migra a la v2.
 */
export function parseBackup(json: string): AppData {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new DataError("El archivo no es una copia de seguridad válida (JSON)");
  }
  if (!isObj(raw) || (raw.version !== 1 && raw.version !== 2)) throw new DataError("Versión de copia de seguridad no compatible");
  const version = raw.version;
  if (!Array.isArray(raw.transactions) || raw.transactions.length > MAX_TX) throw bad();
  if (!Array.isArray(raw.rules) || !Array.isArray(raw.prices) || !isObj(raw.settings)) throw bad();
  const seen = new Set<string>();
  const transactions: Tx[] = [];
  for (const t of raw.transactions) {
    if (!isObj(t)) throw bad();
    const tx = readTx(t, version);
    if (seen.has(tx.id)) continue;
    seen.add(tx.id);
    const kind = str(t.kind, 16) as Kind;
    if (!KINDS.includes(kind)) throw bad();
    const category = str(t.category, 64);
    transactions.push({ ...tx, kind, category: ALL_CATEGORIES.includes(category) ? category : "Otros", categoryLocked: t.categoryLocked === true });
  }
  const rules: Rule[] = raw.rules.slice(0, 5000).flatMap((r) => {
    if (!isObj(r)) return [];
    const pattern = str(r.pattern, 300);
    const category = str(r.category, 64);
    return pattern && ALL_CATEGORIES.includes(category) ? [{ pattern, category }] : [];
  });
  const symbols = new Set(transactions.map((t) => t.symbol));
  const prices: PriceEntry[] = raw.prices.slice(0, 5000).flatMap((p) => {
    if (!isObj(p)) return [];
    const symbol = str(p.symbol, 20, SYMBOL_RE);
    const price = str(p.price, 40, DECIMAL_RE);
    const updatedAt = str(p.updatedAt, 40);
    if (!symbols.has(symbol) || !big(price).gt(0) || Number.isNaN(Date.parse(updatedAt))) return [];
    return [{ symbol, price, updatedAt }];
  });
  // Formatos guardados: uno roto se descarta (son una comodidad), no invalida la copia entera
  const rawProfiles = Array.isArray(raw.settings.importProfiles) ? raw.settings.importProfiles.slice(0, MAX_PROFILES) : [];
  const importProfiles = rawProfiles.flatMap((p) => {
    try {
      return [validProfile(p)];
    } catch {
      return [];
    }
  });
  const settings: Settings = {
    ownIbans: strArray(raw.settings.ownIbans, 34).map(normIban).filter(Boolean),
    ownNames: strArray(raw.settings.ownNames, 300).map(normName).filter(Boolean),
    reviewedAccounts: raw.settings.reviewedAccounts === true,
    // Copias antiguas no tienen este campo: se usa el valor por defecto
    sellFee: typeof raw.settings.sellFee === "string" ? (validFee(raw.settings.sellFee) ?? DEFAULT_SELL_FEE) : DEFAULT_SELL_FEE,
    importProfiles,
    // Última importación y recordatorios de cada cuenta (las copias antiguas no los traen)
    accountPrefs: readAccountPrefs(raw.settings.accountPrefs),
    // Cotizaciones en línea: apagadas salvo que la copia diga lo contrario y traiga el consentimiento
    market: readMarketSettings(raw.settings.market),
  };
  // Planes de inversión (las copias anteriores no los traen); sus compras estimadas ya van en transactions
  const plans = readPlans(raw.plans);
  return reclassifyAll({ ...emptyData(), transactions: transactions.sort(byTs), rules, prices, settings, plans });
}

export function serializeBackup(data: AppData): string {
  return JSON.stringify(data);
}

// ---------- Datos de ejemplo ----------

export const hasDemo = (data: AppData) => data.transactions.some((t) => isDemoId(t.id));
export const hasRealData = (data: AppData) => data.transactions.some((t) => !isDemoId(t.id));

/** Carga la demostración. Solo con la app vacía, para no mezclar datos inventados con los tuyos. */
export function loadDemo(data: AppData, today = new Date()): AppData {
  if (hasRealData(data)) throw new DataError("Los datos de ejemplo solo se pueden cargar con la app vacía.");
  const settings: Settings = {
    ...data.settings,
    ownIbans: [...new Set([...data.settings.ownIbans, DEMO_OWN_IBAN])],
    reviewedAccounts: true,
  };
  const rules = [...data.rules.filter((r) => !DEMO_RULES.some((d) => d.pattern === r.pattern)), ...DEMO_RULES];
  const base: AppData = { ...emptyData(), settings, rules, plans: data.plans };
  return { ...importRows(base, demoTransactions(today)).data, prices: demoPrices(today) };
}

/** Quita todo lo que pertenece a la demostración y deja intactos tus datos. */
export function removeDemo(data: AppData): AppData {
  const transactions = data.transactions.filter((t) => !isDemoId(t.id));
  const symbols = new Set(transactions.map((t) => t.symbol));
  return reclassifyAll({
    ...data,
    transactions,
    prices: data.prices.filter((p) => symbols.has(p.symbol)),
    rules: data.rules.filter((r) => !DEMO_RULES.some((d) => d.pattern === r.pattern && d.category === r.category)),
    settings: {
      ...data.settings,
      ownIbans: data.settings.ownIbans.filter((i) => i !== DEMO_OWN_IBAN),
      reviewedAccounts: transactions.length ? data.settings.reviewedAccounts : false,
      accountPrefs: data.settings.accountPrefs.filter((p) => p.account !== DEMO_ACCOUNT),
    },
  });
}
