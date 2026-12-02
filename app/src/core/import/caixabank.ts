/**
 * CaixaBank (también imagin, que es CaixaBank): movimientos de una cuenta exportados en Excel (.xls) o CSV.
 *
 * Formato de referencia (CaixaBank Now, «Movimientos_cuenta_XXXXXXX.xls», 2026):
 *
 *   Movimientos de la cuenta ESxx xxxx xxxx xxxx xxxx xxxx (CCC: ...)
 *   Importes expresados en euros
 *   Fecha | Fecha valor | Movimiento | Más datos | Importe | Saldo
 *   ...un movimiento por fila, el más reciente primero; fechas e importes como celdas de Excel
 *
 * «Movimiento» es el comercio en los pagos con tarjeta (con «Más datos» vacío) o la operación
 * («TRANSFER INMEDIATA»...) con el ordenante o beneficiario en «Más datos». El export no trae un id por
 * movimiento: se calcula con su contenido, así reimportar un periodo que se solapa no duplica nada.
 */
import type { RawTx } from "../types";
import { ImportError, cleanText, normKey } from "./bytes";
import { idFactory } from "./hash";
import { cleanMerchant, inferOp, validIban } from "./infer";
import { balanceGaps, blank, chronological, noonTimestamps, type StatementLine } from "./statement";
import { isEmptyRow, rowCollector, type ImportParse, type Preset, type Table } from "./types";
import { guessDateOrder, guessDecimal, parseAmount, parseDate, type Cell } from "./values";

export const CAIXABANK_SOURCE = "caixabank";
const LABEL = "CaixaBank";
const ENTITY = "2100"; // código de entidad de CaixaBank (e imagin) dentro del IBAN

const ALIASES = {
  date: ["fecha", "fecha operacion", "f operacion", "fecha de operacion"],
  valueDate: ["fecha valor", "f valor"],
  concept: ["movimiento", "concepto"],
  more: ["mas datos"],
  amount: ["importe", "importe eur", "importe euros"],
  balance: ["saldo", "saldo eur", "saldo euros"],
} as const;
type Col = keyof typeof ALIASES;

const HEADER_SCAN = 15;
const IBAN_RE = /\b([A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?)\b/;

interface Layout {
  headerRow: number;
  cols: Record<Col, number>;
  iban: string | null;
}

function findLayout(table: Table): Layout | null {
  const limit = Math.min(table.rows.length, HEADER_SCAN);
  for (let r = 0; r < limit; r++) {
    const keys = (table.rows[r] ?? []).map(normKey);
    const find = (c: Col) => keys.findIndex((k) => (ALIASES[c] as readonly string[]).includes(k));
    const cols = {
      date: find("date"),
      valueDate: find("valueDate"),
      concept: find("concept"),
      more: find("more"),
      amount: find("amount"),
      balance: find("balance"),
    };
    if (cols.date < 0 || cols.concept < 0 || cols.amount < 0) continue;
    // El número de cuenta va en el título, encima de la cabecera
    const above = table.rows
      .slice(0, r)
      .flat()
      .filter((c): c is string => typeof c === "string")
      .join(" ")
      .toUpperCase();
    const m = /MOVIMIENTOS DE LA CUENTA/.test(above) ? IBAN_RE.exec(above) : null;
    return { headerRow: r, cols, iban: m ? validIban(m[1]) : null };
  }
  return null;
}

interface Line extends StatementLine {
  valueDate: string;
  concept: string;
  more: string;
}

export const caixabankPreset: Preset = {
  id: CAIXABANK_SOURCE,
  label: LABEL,
  detect(table) {
    const l = findLayout(table);
    if (!l) return 0;
    // «Más datos» es propia de CaixaBank; si no está, vale el IBAN de CaixaBank en el título
    if (l.cols.more >= 0) return 0.95;
    if (l.iban?.startsWith("ES") && l.iban.slice(4, 8) === ENTITY) return 0.95;
    return 0;
  },
  parse(table) {
    const l = findLayout(table);
    if (!l) throw new ImportError("No encuentro la cabecera de los movimientos (Fecha, Movimiento, Importe).");
    const { cols } = l;
    const body = table.rows.slice(l.headerRow + 1);
    const sample = (c: number): Cell[] => (c < 0 ? [] : body.slice(0, 200).map((r) => r[c] ?? null));
    const decimal = guessDecimal([...sample(cols.amount), ...sample(cols.balance)]);
    const order = guessDateOrder(sample(cols.date));
    const errors = rowCollector();
    const lines: Line[] = [];

    body.forEach((r, k) => {
      const line = l.headerRow + k + 2;
      if (isEmptyRow(r)) return;
      const cell = (c: number): Cell => (c < 0 ? null : (r[c] ?? null));
      try {
        const date = parseDate(cell(cols.date), order, table.date1904);
        const concept = cleanText(cell(cols.concept));
        if (!concept) throw new Error("movimiento sin concepto");
        const amount = parseAmount(cell(cols.amount), decimal);
        const balance = blank(cell(cols.balance)) ? null : parseAmount(cell(cols.balance), decimal);
        let valueDate = "";
        try {
          if (!blank(cell(cols.valueDate))) valueDate = parseDate(cell(cols.valueDate), order, table.date1904);
        } catch {
          // La fecha valor solo sirve para distinguir movimientos; si no se entiende, se ignora
        }
        lines.push({ line, date, amount, balance, valueDate, concept, more: cleanText(cell(cols.more)) });
      } catch (e) {
        errors.fail(line, e);
      }
    });

    const chrono = chronological(lines, true);
    const stamps = noonTimestamps(chrono);
    const makeId = idFactory(CAIXABANK_SOURCE);
    const account = l.iban ? `${LABEL} ···${l.iban.slice(-4)}` : LABEL;
    const unknown = new Set<string>();

    const rows: RawTx[] = chrono.map((x, i) => {
      const { op, known } = inferOp(x.concept, Number(x.amount), !!x.more);
      if (!known) unknown.add(x.concept.slice(0, 120));
      const withParty = op === "transfer_in" || op === "transfer_out" || op === "direct_debit";
      const name = op === "card" ? cleanMerchant(x.concept) : withParty && x.more ? x.more : x.concept;
      return {
        id: makeId([l.iban ?? "", x.date, x.valueDate, x.concept, x.more, x.amount, x.balance]),
        source: CAIXABANK_SOURCE,
        account,
        ts: stamps[i],
        date: x.date,
        op,
        recurring: false,
        sourceType: x.concept.slice(0, 120),
        name,
        description: name === x.concept ? x.more : x.concept,
        amount: x.amount,
        fee: null,
        tax: null,
        currency: "EUR",
        balance: x.balance,
        symbol: "",
        shares: null,
        price: null,
        assetClass: "",
        counterpartyName: withParty ? x.more : "",
        counterpartyIban: "",
        mccCode: "",
      };
    });

    const warnings: string[] = [];
    const gaps = balanceGaps(chrono);
    if (gaps.gaps) {
      warnings.push(
        `El saldo no cuadra en ${gaps.gaps} ${gaps.gaps === 1 ? "día" : "días"} del archivo: puede que falten movimientos o que se haya editado.`,
      );
    }
    if (!l.iban && rows.length) {
      warnings.push(
        "El archivo no trae el número de cuenta: si traspasas dinero entre esta cuenta y otra tuya, márcala como propia en Ajustes.",
      );
    }

    return {
      importer: CAIXABANK_SOURCE,
      source: LABEL,
      account,
      rows,
      invalid: errors.invalid,
      invalidCount: errors.invalidCount,
      duplicatesInFile: 0,
      unknownTypes: [...unknown].sort(),
      ownIbans: l.iban ? [l.iban] : [],
      warnings,
    } satisfies ImportParse;
  },
};
