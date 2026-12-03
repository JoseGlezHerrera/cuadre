/**
 * Cualquier CSV o Excel de movimientos: la app propone qué columna es qué, el usuario lo confirma y el
 * formato se recuerda (en el dispositivo) para que la próxima vez se importe solo.
 *
 * Un formato se reconoce por su fila de cabecera (o, si no tiene, por la forma de sus filas), no por el
 * nombre del archivo ni por su posición: si el banco añade un título encima, se sigue reconociendo.
 */
import { big } from "../money";
import type { DateOrder, DecimalMark, ImportProfile, ProfileColumns, RawTx } from "../types";
import { ImportError, cleanText, normKey } from "./bytes";
import { idFactory, stableHash } from "./hash";
import { cleanMerchant, inferOp } from "./infer";
import { balanceGaps, blank, chronological, noonTimestamps, type StatementLine } from "./statement";
import { isEmptyRow, rowCollector, type ImportParse, type Table } from "./types";
import {
  guessDateOrder,
  guessDecimal,
  looksLikeAmount,
  looksLikeDate,
  parseAmount,
  parseDate,
  type Cell,
} from "./values";

export const GENERIC_SOURCE = "generic";

/** Nombres de columna habituales (ya normalizados: minúsculas, sin acentos ni signos). */
const NAMES: Record<keyof ProfileColumns, readonly string[]> = {
  date: [
    "fecha", "fecha operacion", "f operacion", "fecha de operacion", "fecha contable", "fecha movimiento",
    "fecha transaccion", "date", "booking date", "transaction date", "started date", "completed date", "datum",
    "buchungsdatum",
  ],
  description: [
    "concepto", "descripcion", "movimiento", "detalle", "concepto ampliado", "description", "payee", "partner name",
    "beneficiario", "details", "transaction details", "memo", "texto", "verwendungszweck", "concepto movimiento",
    "operacion",
  ],
  amount: [
    "importe", "importe eur", "importe euros", "importe en euros", "cantidad", "monto", "amount", "amount eur",
    "betrag", "betrag eur",
  ],
  debit: ["cargo", "cargos", "debe", "debito", "debit", "gasto", "gastos", "salida", "paid out", "money out", "importe cargo"],
  credit: ["abono", "abonos", "haber", "credito", "credit", "ingreso", "ingresos", "entrada", "paid in", "money in", "importe abono"],
  balance: ["saldo", "saldo eur", "saldo disponible", "saldo contable", "disponible", "balance", "kontostand"],
  currency: ["moneda", "divisa", "currency", "waehrung", "wahrung"],
};

const HEADER_SCAN = 30;
const SAMPLE = 60;

const filled = (r: readonly Cell[] | undefined) => (r ?? []).filter((c) => !blank(c));
const trimEnd = (r: readonly Cell[]) => {
  let n = r.length;
  while (n > 0 && blank(r[n - 1])) n--;
  return r.slice(0, n);
};
const amountLike = (c: Cell) => looksLikeAmount(c) && !looksLikeDate(c);

/** ¿Fila de títulos? Al menos dos celdas y casi todas texto (ni fechas ni importes). */
function headerLike(r: readonly Cell[] | undefined): boolean {
  const cells = filled(r);
  if (cells.length < 2) return false;
  const texts = cells.filter((c) => typeof c === "string" && !looksLikeDate(c) && !looksLikeAmount(c)).length;
  return texts / cells.length >= 0.6;
}

/** ¿Fila de un movimiento? Una fecha y, en otra celda, un importe. */
const dataLike = (r: readonly Cell[] | undefined) => !!r && r.some(looksLikeDate) && r.some(amountLike);

/** Cabecera: la última fila de títulos antes del primer movimiento (o -1 si el archivo no tiene). */
export function findHeaderRow(table: Table): number {
  let header = -1;
  const limit = Math.min(table.rows.length, HEADER_SCAN);
  for (let r = 0; r < limit; r++) {
    if (dataLike(table.rows[r])) return header;
    if (headerLike(table.rows[r])) header = r;
  }
  return header;
}

/** ¿Hay algo que se parezca a un extracto? (filas con fecha e importe) */
export const hasStatementRows = (table: Table) => table.rows.slice(0, HEADER_SCAN + SAMPLE).some(dataLike);

/** Identificador del formato: sus cabeceras o, si no tiene, la forma de sus filas (fecha, importe, texto...). */
export function formatId(table: Table, headerRow: number): string {
  if (headerRow >= 0) {
    const names = trimEnd(table.rows[headerRow] ?? []).map(normKey);
    return `fmt-${stableHash(["h", ...names]).slice(0, 24)}`;
  }
  const first = table.rows.find((r) => dataLike(r)) ?? [];
  const shape = trimEnd(first)
    .map((c) => (looksLikeDate(c) ? "d" : amountLike(c) ? "a" : blank(c) ? "e" : "t"))
    .join("");
  return `fmt-${stableHash(["n", shape]).slice(0, 24)}`;
}

/** Formato guardado que encaja con este archivo, y dónde está su cabecera. */
export function findProfile(
  table: Table,
  profiles: readonly ImportProfile[],
): { profile: ImportProfile; headerRow: number } | null {
  if (!profiles.length) return null;
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const limit = Math.min(table.rows.length, HEADER_SCAN);
  for (let r = 0; r < limit; r++) {
    if (!headerLike(table.rows[r])) continue;
    const p = byId.get(formatId(table, r));
    if (p) return { profile: p, headerRow: r };
  }
  const p = byId.get(formatId(table, -1));
  return p && p.headerRow === -1 ? { profile: p, headerRow: -1 } : null;
}

/** Propuesta de mapeo para que el usuario solo tenga que confirmarla. */
export interface MappingSuggestion {
  id: string;
  headerRow: number;
  columns: ProfileColumns; // date/description = -1 si no se ha encontrado
  dateOrder: DateOrder;
  decimal: DecimalMark;
  width: number; // columnas
  headers: string[]; // nombres para los selectores («Columna 3» si no hay cabecera)
}

const bodyOf = (table: Table, headerRow: number) => table.rows.slice(headerRow + 1);

export function suggestMapping(table: Table): MappingSuggestion {
  const headerRow = findHeaderRow(table);
  const headerCells = headerRow >= 0 ? trimEnd(table.rows[headerRow] ?? []) : [];
  const keys = headerCells.map(normKey);
  const sample = bodyOf(table, headerRow).filter((r) => filled(r).length >= 2).slice(0, SAMPLE);
  const width = Math.min(64, Math.max(headerCells.length, ...sample.map((r) => trimEnd(r).length), 1));
  const column = (c: number) => sample.map((r) => r[c] ?? null);
  const share = (c: number, test: (v: Cell) => boolean) => {
    const vals = column(c).filter((v) => !blank(v));
    return vals.length ? vals.filter(test).length / vals.length : 0;
  };
  const taken = new Set<number>();
  const byName = (field: keyof ProfileColumns, contains: readonly string[] = [], not: readonly string[] = []) => {
    // Por orden de preferencia del nombre, no de posición: «Concepto» antes que «Movimiento» u «Operación»
    let i = -1;
    for (const name of NAMES[field]) {
      i = keys.findIndex((k, c) => !taken.has(c) && k === name);
      if (i >= 0) break;
    }
    if (i < 0 && contains.length) {
      i = keys.findIndex((k, c) => !taken.has(c) && contains.some((w) => k.includes(w)) && !not.some((w) => k.includes(w)));
    }
    if (i >= 0) taken.add(i);
    return i;
  };
  const range = [...Array(width).keys()];
  const firstWhere = (test: (c: number) => boolean) => {
    const i = range.find((c) => !taken.has(c) && test(c)) ?? -1;
    if (i >= 0) taken.add(i);
    return i;
  };

  let date = byName("date", ["fecha", "date"], ["valor", "value"]);
  if (date < 0) date = firstWhere((c) => share(c, looksLikeDate) >= 0.8);
  let amount: number | null = byName("amount", ["importe", "amount", "betrag"], ["cargo", "abono"]);
  let debit: number | null = null;
  let credit: number | null = null;
  if (amount < 0) {
    debit = byName("debit");
    credit = byName("credit");
    if (debit < 0 || credit < 0) {
      if (debit >= 0) taken.delete(debit);
      if (credit >= 0) taken.delete(credit);
      debit = credit = null;
      // Sin nombre: la primera columna de importes, mejor si tiene negativos
      const amounts = range.filter((c) => !taken.has(c) && share(c, amountLike) >= 0.8);
      const signed = amounts.find((c) => column(c).some((v) => (typeof v === "number" ? v < 0 : /^\s*[-−(]|-\s*$/.test(String(v ?? "")))));
      amount = signed ?? amounts[0] ?? -1;
      if (amount >= 0) taken.add(amount);
    } else amount = null;
  }
  let balance: number | null = byName("balance", ["saldo", "balance"]);
  if (balance < 0) balance = null;
  let currency: number | null = byName("currency");
  if (currency < 0) currency = null;
  let description = byName("description", ["concepto", "descripcion", "description", "detalle", "movimiento"]);
  if (description < 0) {
    // La columna con más texto
    let best = -1;
    let bestLen = 0;
    for (const c of range) {
      if (taken.has(c)) continue;
      const texts = column(c).filter((v): v is string => typeof v === "string" && !!v.trim() && !looksLikeDate(v) && !looksLikeAmount(v));
      const len = texts.reduce((s, v) => s + v.length, 0);
      if (len > bestLen) {
        best = c;
        bestLen = len;
      }
    }
    description = best;
  }

  const amountSamples = [amount, debit, credit, balance].flatMap((c) => (c === null || c < 0 ? [] : column(c)));
  const headers = range.map((c) => {
    const name = cleanText(headerCells[c] ?? "", 40);
    return name || `Columna ${c + 1}`;
  });
  return {
    id: formatId(table, headerRow),
    headerRow,
    columns: { date, description, amount: amount !== null && amount < 0 ? null : amount, debit, credit, balance, currency },
    dateOrder: date >= 0 ? guessDateOrder(column(date)) : "dmy",
    decimal: guessDecimal(amountSamples),
    width,
    headers,
  };
}

/** Primeras filas tal cual, para que el usuario vea lo que está mapeando. */
export function previewRows(table: Table, headerRow: number, n = 4): Cell[][] {
  return bodyOf(table, headerRow)
    .filter((r) => filled(r).length >= 2)
    .slice(0, n);
}

const CURRENCY_RE = /^[A-Z]{3}$/;
function currencyOf(c: Cell): string {
  const s = cleanText(c, 8).toUpperCase();
  if (s === "€") return "EUR";
  return CURRENCY_RE.test(s) ? s : "EUR";
}

interface Line extends StatementLine {
  text: string;
  currency: string;
}

/** Importa con un mapeo (guardado o recién elegido por el usuario). */
export function parseWithProfile(table: Table, profile: ImportProfile, headerRow = profile.headerRow): ImportParse {
  const c = profile.columns;
  if (c.amount === null && (c.debit === null || c.credit === null)) {
    throw new ImportError("Falta la columna del importe (o las de cargos y abonos).");
  }
  const account = cleanText(profile.name, 60) || "Cuenta";
  const errors = rowCollector();
  const lines: Line[] = [];
  bodyOf(table, headerRow).forEach((r, k) => {
    const line = headerRow + k + 2;
    const cell = (i: number | null): Cell => (i === null || i < 0 ? null : (r[i] ?? null));
    // Filas vacías, de una sola celda o sin fecha ni importe (títulos, totales, «Saldo final»...): no son
    // movimientos. Con importe pero sin fecha, sí es un error que hay que contar.
    if (isEmptyRow(r) || filled(r).length < 2) return;
    const amountCells = c.amount !== null ? [cell(c.amount)] : [cell(c.debit), cell(c.credit)];
    if (blank(cell(c.date)) && amountCells.every(blank)) return;
    try {
      const date = parseDate(cell(c.date), profile.dateOrder, table.date1904);
      let amount: string;
      if (c.amount !== null) amount = parseAmount(cell(c.amount), profile.decimal);
      else {
        const d = blank(cell(c.debit)) ? null : parseAmount(cell(c.debit), profile.decimal);
        const cr = blank(cell(c.credit)) ? null : parseAmount(cell(c.credit), profile.decimal);
        if (d === null && cr === null) throw new Error("importe vacío");
        // Los cargos a veces vienen en positivo y a veces en negativo: siempre restan
        amount = big(cr).abs().minus(big(d).abs()).toFixed();
      }
      const balance = blank(cell(c.balance)) ? null : parseAmount(cell(c.balance), profile.decimal);
      lines.push({
        line,
        date,
        amount,
        balance,
        text: cleanText(cell(c.description)) || "Sin concepto",
        currency: c.currency === null ? "EUR" : currencyOf(cell(c.currency)),
      });
    } catch (e) {
      errors.fail(line, e);
    }
  });

  const chrono = chronological(lines, true);
  const stamps = noonTimestamps(chrono);
  const makeId = idFactory(GENERIC_SOURCE);
  const rows: RawTx[] = chrono.map((x, i) => {
    const { op } = inferOp(x.text, Number(x.amount), false);
    return {
      // El formato (no el nombre que le pongas) entra en el id: renombrar la cuenta no duplica nada
      id: makeId([profile.id, x.date, x.text, x.amount, x.balance, x.currency]),
      source: GENERIC_SOURCE,
      account,
      ts: stamps[i],
      date: x.date,
      op,
      recurring: false,
      sourceType: "",
      name: op === "card" ? cleanMerchant(x.text) : x.text,
      description: op === "card" ? x.text : "",
      amount: x.amount,
      fee: null,
      tax: null,
      currency: x.currency,
      balance: x.balance,
      symbol: "",
      shares: null,
      price: null,
      assetClass: "",
      counterpartyName: "",
      counterpartyIban: "",
      mccCode: "",
    };
  });

  const warnings: string[] = [];
  const gaps = balanceGaps(chrono);
  if (gaps.gaps) {
    warnings.push(
      `El saldo no cuadra en ${gaps.gaps} ${gaps.gaps === 1 ? "día" : "días"} del archivo: revisa que la columna del saldo sea la correcta o que no falten movimientos.`,
    );
  }
  const foreign = [...new Set(rows.filter((r) => r.currency !== "EUR").map((r) => r.currency))];
  if (foreign.length) {
    warnings.push(`Hay movimientos en ${foreign.join(", ")}: la app los suma como si fueran euros.`);
  }

  return {
    importer: GENERIC_SOURCE,
    source: account,
    account,
    rows,
    invalid: errors.invalid,
    invalidCount: errors.invalidCount,
    duplicatesInFile: 0,
    unknownTypes: [],
    ownIbans: [],
    warnings,
  };
}
