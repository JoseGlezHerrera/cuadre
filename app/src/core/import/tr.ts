/**
 * Trade Republic: «Transaction export» (CSV).
 *
 * Cabecera esperada (export oficial, abril 2026):
 * datetime,date,account_type,category,type,asset_class,name,symbol,shares,price,amount,
 * fee,tax,currency,original_amount,original_currency,fx_rate,description,transaction_id,
 * counterparty_name,counterparty_iban,payment_reference,mcc_code
 */
import { DECIMAL_RE, cashDelta } from "../money";
import type { Op, RawTx } from "../types";
import { ImportError, cleanText } from "./bytes";
import { CsvError, sniffDelimiter, tokenize } from "./csv";
import { isEmptyRow, rowCollector, type ImportParse, type Preset, type Table } from "./types";
import { excelSerialToIso, numberToDecimal, type Cell } from "./values";

export const TR_SOURCE = "tr";
export const TR_ACCOUNT = "Trade Republic";
export const REQUIRED_COLUMNS = ["datetime", "date", "category", "type", "amount", "transaction_id"] as const;

/** Fila de Trade Republic tal cual (también es el formato de los datos guardados antes de la v2). */
export interface TrRow {
  id: string;
  ts: string;
  date: string;
  accountType: string;
  trCategory: string; // CASH / TRADING
  type: string; // CARD_TRANSACTION, BUY, ...
  assetClass: string;
  name: string;
  symbol: string;
  shares: string | null;
  price: string | null;
  amount: string | null;
  fee: string | null;
  tax: string | null;
  currency: string;
  description: string;
  counterpartyName: string;
  counterpartyIban: string;
  mccCode: string;
}

const BUY_TYPE = /BUY|SAVINGS_PLAN|SAVEBACK|ROUND_UP/;
const RECURRING_TYPE = /SAVINGS_PLAN|SAVEBACK|ROUND_UP/;

/**
 * Código de TR → operación canónica. El orden reproduce el que usaba el clasificador antes de la v2
 * (dividendo, inversión, intereses, transferencias, comisiones, tarjeta): los resultados no cambian.
 */
export function trOp(r: Pick<TrRow, "type" | "trCategory" | "symbol" | "amount" | "fee" | "tax">): Op {
  const t = r.type.toUpperCase();
  if (t.includes("DIVIDEND")) return "dividend";
  if (r.trCategory === "TRADING" || r.symbol || t.includes("SAVINGS_PLAN") || t.includes("IPO")) {
    if (t.includes("SELL")) return "sell";
    if (!t.includes("IPO_SUBSCRIPTION") && BUY_TYPE.test(t) && (r.trCategory === "TRADING" || RECURRING_TYPE.test(t))) return "buy";
    if (t.includes("IPO")) return "subscription";
    return "invest_other";
  }
  if (t.includes("INTEREST")) return "interest";
  if (t.includes("DIRECT_DEBIT")) return "direct_debit";
  if (t.includes("TRANSFER") || t.includes("SEPA")) return cashDelta(r).gte(0) ? "transfer_in" : "transfer_out";
  if (/(^|_)FEE($|_)/.test(t)) return "fee";
  if (t.includes("CARD")) return t.includes("ATM") || t.includes("WITHDRAWAL") ? "cash" : "card";
  return "other";
}

export const trRecurring = (r: Pick<TrRow, "type" | "description">) =>
  RECURRING_TYPE.test(r.type.toUpperCase()) || /savings plan|sparplan|plan de inversi/i.test(r.description);

/** Fila de TR (o dato guardado de la v1) → movimiento canónico. */
export function fromTrRow(r: TrRow, source = TR_SOURCE, account = TR_ACCOUNT): RawTx {
  return {
    id: r.id,
    source,
    account,
    ts: r.ts,
    date: r.date,
    op: trOp(r),
    recurring: trRecurring(r),
    sourceType: r.type,
    name: r.name,
    description: r.description,
    amount: r.amount,
    fee: r.fee,
    tax: r.tax,
    currency: r.currency,
    balance: null,
    symbol: r.symbol,
    shares: r.shares,
    price: r.price,
    assetClass: r.assetClass,
    counterpartyName: r.counterpartyName,
    counterpartyIban: r.counterpartyIban,
    mccCode: r.mccCode,
  };
}

// ---------- Lectura del CSV ----------

const ID_RE = /^[A-Za-z0-9._:-]{1,80}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TS_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/;
const SYMBOL_RE = /^[A-Z0-9.]{0,20}$/;
const MCC_RE = /^\d{0,4}$/;

function validDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100;
}

function parseTs(s: string): string {
  const m = TS_RE.exec(s);
  if (!m) throw new Error(`fecha/hora no válida: ${s.slice(0, 40)}`);
  const frac = (m[3] ?? "0").padEnd(3, "0").slice(0, 3);
  const tz = !m[4] || m[4] === "Z" ? "Z" : m[4];
  const d = new Date(`${m[1]}T${m[2]}.${frac}${tz}`);
  if (Number.isNaN(d.getTime())) throw new Error(`fecha/hora no válida: ${s.slice(0, 40)}`);
  return d.toISOString();
}

/** Texto de una celda (si alguien abrió el CSV en Excel y lo guardó, los números llegan como número). */
const text = (c: Cell): string => (typeof c === "number" ? numberToDecimal(c) : c == null ? "" : String(c));

function num(c: Cell, col: string): string | null {
  if (typeof c === "number") return numberToDecimal(c);
  const s = text(c).trim();
  if (!s) return null;
  if (!DECIMAL_RE.test(s)) throw new Error(`número no válido en ${col}: ${s.slice(0, 30)}`);
  // Normaliza ("600.000000" → "600"), sin perder precisión
  const [int, dec = ""] = s.split(".");
  const d = dec.replace(/0+$/, "");
  const i = int.replace(/^(-?)0+(?=\d)/, "$1");
  const out = d ? `${i}.${d}` : i;
  return out === "-0" ? "0" : out;
}

const headerOf = (table: Table) => (table.rows[0] ?? []).map((h) => text(h).trim().toLowerCase());

export const trPreset: Preset = {
  id: TR_SOURCE,
  label: TR_ACCOUNT,
  detect(table) {
    const header = headerOf(table);
    const present = REQUIRED_COLUMNS.filter((c) => header.includes(c)).length;
    if (present === REQUIRED_COLUMNS.length) return 1;
    // Casi todas: es de TR pero de un formato distinto; mejor decirlo que pedir un mapeo
    return present >= 4 ? 0.9 : 0;
  },
  parse(table) {
    const header = headerOf(table);
    const missing = REQUIRED_COLUMNS.filter((c) => !header.includes(c));
    if (missing.length) {
      throw new ImportError(`Parece un export de Trade Republic, pero le faltan columnas: ${missing.join(", ")}.`);
    }
    const idx = new Map(header.map((h, i) => [h, i]));
    const get = (r: Cell[], col: string): Cell => {
      const i = idx.get(col);
      return i === undefined ? "" : (r[i] ?? "");
    };
    const rows: RawTx[] = [];
    const errors = rowCollector();
    const seen = new Set<string>();
    const unknown = new Set<string>();
    let duplicatesInFile = 0;

    table.rows.slice(1).forEach((r, k) => {
      const line = k + 2;
      if (isEmptyRow(r)) return;
      try {
        const id = text(get(r, "transaction_id")).trim();
        if (!ID_RE.test(id)) throw new Error("transaction_id no válido");
        if (seen.has(id)) {
          duplicatesInFile++;
          return;
        }
        const dateCell = get(r, "date");
        const date = typeof dateCell === "number" ? (excelSerialToIso(dateCell) ?? "") : text(dateCell).trim();
        if (!validDate(date)) throw new Error(`fecha no válida: ${String(dateCell).slice(0, 20)}`);
        const type = cleanText(get(r, "type"), 64).toUpperCase();
        if (!type) throw new Error("tipo vacío");
        const symbol = cleanText(get(r, "symbol"), 20).toUpperCase();
        if (!SYMBOL_RE.test(symbol)) throw new Error("símbolo/ISIN no válido");
        const mcc = cleanText(get(r, "mcc_code"), 4);
        const row: TrRow = {
          id,
          ts: parseTs(text(get(r, "datetime")).trim() || `${date}T00:00:00Z`),
          date,
          accountType: cleanText(get(r, "account_type"), 32),
          trCategory: cleanText(get(r, "category"), 32).toUpperCase(),
          type,
          assetClass: cleanText(get(r, "asset_class"), 32),
          name: cleanText(get(r, "name")),
          symbol,
          shares: num(get(r, "shares"), "shares"),
          price: num(get(r, "price"), "price"),
          amount: num(get(r, "amount"), "amount"),
          fee: num(get(r, "fee"), "fee"),
          tax: num(get(r, "tax"), "tax"),
          currency: cleanText(get(r, "currency"), 8).toUpperCase() || "EUR",
          description: cleanText(get(r, "description")),
          counterpartyName: cleanText(get(r, "counterparty_name")),
          counterpartyIban: cleanText(get(r, "counterparty_iban"), 34).replace(/\s/g, "").toUpperCase(),
          mccCode: MCC_RE.test(mcc) ? mcc : "",
        };
        const tx = fromTrRow(row);
        if (tx.op === "other") unknown.add(type);
        seen.add(id);
        rows.push(tx);
      } catch (e) {
        errors.fail(line, e);
      }
    });

    return {
      importer: TR_SOURCE,
      source: TR_ACCOUNT,
      account: TR_ACCOUNT,
      rows,
      invalid: errors.invalid,
      invalidCount: errors.invalidCount,
      duplicatesInFile,
      unknownTypes: [...unknown].sort(),
      ownIbans: [],
      warnings: [],
    };
  },
};

/** Atajo para pruebas y para quien tenga el texto del CSV a mano. */
export function parseTrCsv(input: string): ImportParse {
  const text = input.replace(/^﻿/, "");
  if (!text.trim()) throw new CsvError("El archivo está vacío");
  const table: Table = { rows: tokenize(text, sniffDelimiter(text)), format: "csv" };
  if (trPreset.detect(table) < 0.9) {
    throw new CsvError("No parece un export de transacciones de Trade Republic");
  }
  return trPreset.parse(table);
}
