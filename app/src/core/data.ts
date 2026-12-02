/** Operaciones puras sobre AppData: importar, reclasificar, editar, copia de seguridad. */
import {
  ALL_CATEGORIES,
  categoriesFor,
  classify,
  isOwnCounterparty,
  isUnknownType,
  merchantOf,
  normIban,
  normName,
} from "./categorize";
import type { RawTx } from "./csv";
import { DEMO_OWN_IBAN, DEMO_RULES, demoPrices, demoTransactions, isDemoId } from "./demo";
import { DECIMAL_RE, big } from "./money";
import { DEFAULT_SELL_FEE, emptyData, type AppData, type Kind, type PriceEntry, type Rule, type Settings, type Tx } from "./types";

export interface ImportOutcome {
  data: AppData;
  inserted: number;
  skipped: number;
  unknownTypes: string[];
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

export function importRows(data: AppData, rows: readonly RawTx[]): ImportOutcome {
  const existing = new Set(data.transactions.map((t) => t.id));
  const added: Tx[] = [];
  const unknown = new Set<string>();
  for (const r of rows) {
    if (existing.has(r.id)) continue;
    existing.add(r.id);
    const c = classify(r, data.settings, data.rules);
    if (isUnknownType(r, c)) unknown.add(r.type);
    added.push(applyClassification(r, null, data.settings, data.rules));
  }
  return {
    data: { ...data, transactions: [...data.transactions, ...added].sort(byTs) },
    inserted: added.length,
    skipped: rows.length - added.length,
    unknownTypes: [...unknown].sort(),
  };
}

export function reclassifyAll(data: AppData): AppData {
  return {
    ...data,
    transactions: data.transactions.map((t) => applyClassification(t, t, data.settings, data.rules)),
  };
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
    if (!/TRANSFER|SEPA/.test(t.type) || /DIRECT_DEBIT/.test(t.type)) continue;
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

// ---------- Copia de seguridad ----------

const MAX_TX = 200_000;
const KINDS: Kind[] = ["gasto", "ingreso", "interno", "inversion", "otro"];
const ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SYMBOL_RE = /^[A-Z0-9.]{0,20}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number, re?: RegExp): string => {
  if (typeof v !== "string" || v.length > max || (re && !re.test(v))) throw new DataError("Copia de seguridad dañada o no válida");
  return v;
};
const dec = (v: unknown): string | null => {
  if (v === null) return null;
  return str(v, 40, DECIMAL_RE);
};
const strArray = (v: unknown, max: number): string[] => {
  if (!Array.isArray(v) || v.length > 1000) throw new DataError("Copia de seguridad dañada o no válida");
  return v.map((x) => str(x, max));
};

/** Valida una copia de seguridad campo a campo. Nunca confía en el contenido. */
export function parseBackup(json: string): AppData {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new DataError("El archivo no es una copia de seguridad válida (JSON)");
  }
  if (!isObj(raw) || raw.version !== 1) throw new DataError("Versión de copia de seguridad no compatible");
  if (!Array.isArray(raw.transactions) || raw.transactions.length > MAX_TX) throw new DataError("Copia de seguridad dañada o no válida");
  if (!Array.isArray(raw.rules) || !Array.isArray(raw.prices) || !isObj(raw.settings)) {
    throw new DataError("Copia de seguridad dañada o no válida");
  }
  const seen = new Set<string>();
  const transactions: Tx[] = [];
  for (const t of raw.transactions) {
    if (!isObj(t)) throw new DataError("Copia de seguridad dañada o no válida");
    const id = str(t.id, 80, ID_RE);
    if (seen.has(id)) continue;
    seen.add(id);
    const ts = str(t.ts, 40);
    if (Number.isNaN(Date.parse(ts))) throw new DataError("Copia de seguridad dañada o no válida");
    const kind = str(t.kind, 16) as Kind;
    if (!KINDS.includes(kind)) throw new DataError("Copia de seguridad dañada o no válida");
    const category = str(t.category, 64);
    transactions.push({
      id,
      ts: new Date(ts).toISOString(),
      date: str(t.date, 10, DATE_RE),
      accountType: str(t.accountType, 32),
      trCategory: str(t.trCategory, 32),
      type: str(t.type, 64),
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
      kind,
      category: ALL_CATEGORIES.includes(category) ? category : "Otros",
      categoryLocked: t.categoryLocked === true,
    });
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
  const settings: Settings = {
    ownIbans: strArray(raw.settings.ownIbans, 34).map(normIban).filter(Boolean),
    ownNames: strArray(raw.settings.ownNames, 300).map(normName).filter(Boolean),
    reviewedAccounts: raw.settings.reviewedAccounts === true,
    // Copias antiguas no tienen este campo: se usa el valor por defecto
    sellFee: typeof raw.settings.sellFee === "string" ? (validFee(raw.settings.sellFee) ?? DEFAULT_SELL_FEE) : DEFAULT_SELL_FEE,
  };
  return reclassifyAll({ ...emptyData(), transactions: transactions.sort(byTs), rules, prices, settings });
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
  const base: AppData = { ...emptyData(), settings, rules };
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
    },
  });
}
