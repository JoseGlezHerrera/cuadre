/**
 * Parser del "Transaction export" (CSV) de Trade Republic.
 *
 * Cabecera esperada (export oficial, abril 2026):
 * datetime,date,account_type,category,type,asset_class,name,symbol,shares,price,amount,
 * fee,tax,currency,original_amount,original_currency,fx_rate,description,transaction_id,
 * counterparty_name,counterparty_iban,payment_reference,mcc_code
 */
import { DECIMAL_RE } from "./money";
import type { Tx } from "./types";

export type RawTx = Omit<Tx, "kind" | "category" | "categoryLocked">;

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 200_000;
const MAX_FIELDS = 64;
const MAX_FIELD_LEN = 4000;
const MAX_TEXT = 300;

export const REQUIRED_COLUMNS = ["datetime", "date", "category", "type", "amount", "transaction_id"] as const;

export class CsvError extends Error {}

export interface ParseResult {
  rows: RawTx[];
  invalid: { line: number; reason: string }[]; // primeras 50
  invalidCount: number;
  duplicatesInFile: number;
}

/** Tokenizador RFC 4180: comillas, comillas escapadas, saltos de línea dentro de campos, CRLF. */
export function tokenize(text: string, delimiter: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const n = text.length;

  const pushField = () => {
    if (row.length >= MAX_FIELDS) throw new CsvError("Demasiadas columnas en una fila");
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    out.push(row);
    row = [];
    if (out.length > MAX_ROWS + 1) throw new CsvError(`El archivo supera ${MAX_ROWS} filas`);
  };

  while (i < n) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
    } else if (c === '"' && field === "") {
      inQuotes = true;
    } else if (c === delimiter) {
      pushField();
    } else if (c === "\n" || c === "\r") {
      pushRow();
      if (c === "\r" && text[i + 1] === "\n") i++;
    } else {
      field += c;
    }
    if (field.length > MAX_FIELD_LEN) throw new CsvError("Campo demasiado largo: el archivo no parece un export válido");
    i++;
  }
  if (inQuotes) throw new CsvError("Comillas sin cerrar: el archivo está cortado o dañado");
  if (field !== "" || row.length > 0) pushRow();
  return out;
}

// Quita caracteres de control (salvo espacio) y recorta longitud
const clean = (v: string | undefined, max = MAX_TEXT): string =>
  (v ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ")
    .trim()
    .slice(0, max);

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

function num(v: string | undefined, col: string): string | null {
  const s = (v ?? "").trim();
  if (!s) return null;
  if (!DECIMAL_RE.test(s)) throw new Error(`número no válido en ${col}: ${s.slice(0, 30)}`);
  // Normaliza ("600.000000" → "600"), sin perder precisión
  const [int, dec = ""] = s.split(".");
  const d = dec.replace(/0+$/, "");
  const i = int.replace(/^(-?)0+(?=\d)/, "$1");
  const out = d ? `${i}.${d}` : i;
  return out === "-0" ? "0" : out;
}

export function parseTrCsv(input: string): ParseResult {
  const text = input.replace(/^﻿/, "");
  if (!text.trim()) throw new CsvError("El archivo está vacío");
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const table = tokenize(text, delimiter);
  const header = (table.shift() ?? []).map((h) => h.trim().toLowerCase());
  const missing = REQUIRED_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) {
    throw new CsvError(
      `No parece un export de transacciones de Trade Republic (faltan columnas: ${missing.join(", ")})`,
    );
  }
  const idx = new Map(header.map((h, i) => [h, i]));
  const get = (r: string[], col: string) => {
    const i = idx.get(col);
    return i === undefined ? "" : r[i] ?? "";
  };

  const rows: RawTx[] = [];
  const invalid: ParseResult["invalid"] = [];
  const seen = new Set<string>();
  let duplicatesInFile = 0;
  let invalidCount = 0;

  table.forEach((r, k) => {
    const line = k + 2;
    if (r.every((v) => !v.trim())) return; // línea vacía
    try {
      const id = get(r, "transaction_id").trim();
      if (!ID_RE.test(id)) throw new Error("transaction_id no válido");
      if (seen.has(id)) {
        duplicatesInFile++;
        return;
      }
      const date = get(r, "date").trim();
      if (!validDate(date)) throw new Error(`fecha no válida: ${date.slice(0, 20)}`);
      const type = clean(get(r, "type"), 64).toUpperCase();
      if (!type) throw new Error("tipo vacío");
      const symbol = clean(get(r, "symbol"), 20).toUpperCase();
      if (!SYMBOL_RE.test(symbol)) throw new Error("símbolo/ISIN no válido");
      const mcc = clean(get(r, "mcc_code"), 4);
      const tx: RawTx = {
        id,
        ts: parseTs(get(r, "datetime").trim() || `${date}T00:00:00Z`),
        date,
        accountType: clean(get(r, "account_type"), 32),
        trCategory: clean(get(r, "category"), 32).toUpperCase(),
        type,
        assetClass: clean(get(r, "asset_class"), 32),
        name: clean(get(r, "name")),
        symbol,
        shares: num(get(r, "shares"), "shares"),
        price: num(get(r, "price"), "price"),
        amount: num(get(r, "amount"), "amount"),
        fee: num(get(r, "fee"), "fee"),
        tax: num(get(r, "tax"), "tax"),
        currency: clean(get(r, "currency"), 8).toUpperCase() || "EUR",
        description: clean(get(r, "description")),
        counterpartyName: clean(get(r, "counterparty_name")),
        counterpartyIban: clean(get(r, "counterparty_iban"), 34).replace(/\s/g, "").toUpperCase(),
        mccCode: MCC_RE.test(mcc) ? mcc : "",
      };
      seen.add(id);
      rows.push(tx);
    } catch (e) {
      invalidCount++;
      if (invalid.length < 50) invalid.push({ line, reason: (e as Error).message });
    }
  });

  return { rows, invalid, invalidCount, duplicatesInFile };
}
