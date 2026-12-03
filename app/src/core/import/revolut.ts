/**
 * Revolut (cuenta personal): «Estado de cuenta» en CSV desde la app o la web.
 *
 *   Type, Product, Started Date, Completed Date, Description, Amount, Fee, Currency, State, Balance
 *
 * - Una fila por operación; «Amount» lleva signo y la comisión va aparte, en «Fee» (en positivo: es un
 *   coste que se suma al cargo). El saldo («Balance») es el que queda tras importe y comisión.
 * - Solo cuentan las completadas (State = COMPLETED); las pendientes o revertidas no han movido dinero.
 * - Cada divisa es una cartera y se exporta por separado. Cuadre trabaja en euros: lo que no es EUR no se
 *   importa, y se avisa (pasar euros a otra divisa ya aparece como «Cambio de divisa» en la cartera en euros).
 * - La fecha es la de «Completed Date» (cuando se mueve el saldo), con su hora.
 */
import { big } from "../money";
import type { Op, RawTx } from "../types";
import { cleanText } from "./bytes";
import { idFactory } from "./hash";
import { cellAt, findHeader, type Aliases } from "./header";
import { cleanMerchant, inferOp } from "./infer";
import { balanceGaps, blank, chronological, type StatementLine } from "./statement";
import { isEmptyRow, rowCollector, type ImportParse, type Preset } from "./types";
import { guessDecimal, parseAmount, parseDate, type Cell } from "./values";

export const REVOLUT_SOURCE = "revolut";

type Col = "type" | "product" | "started" | "completed" | "description" | "amount" | "fee" | "currency" | "state" | "balance";
// Inglés (el de la exportación) y español, por si la app la traduce
const ALIASES: Aliases<Col> = {
  type: ["type", "tipo"],
  product: ["product", "producto"],
  started: ["started date", "fecha de inicio"],
  completed: ["completed date", "fecha de finalizacion", "fecha de fin", "fecha completada"],
  description: ["description", "descripcion"],
  amount: ["amount", "importe", "cantidad"],
  fee: ["fee", "comision", "comisiones"],
  currency: ["currency", "divisa", "moneda"],
  state: ["state", "estado"],
  balance: ["balance", "saldo"],
};
const REQUIRED: Col[] = ["type", "started", "description", "amount", "currency", "state"];
const COMPLETED = /^(COMPLETED|COMPLETADO|COMPLETADA)$/i;
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/;

/** Operación según el tipo de Revolut; lo desconocido, por el texto. */
function opOf(type: string, amount: number, text: string): { op: Op; known: boolean } {
  const t = type.toUpperCase();
  const k = (op: Op) => ({ op, known: true });
  if (/^CARD_(PAYMENT|REFUND|CHARGEBACK)$/.test(t)) return k("card");
  if (t === "ATM") return k("cash");
  if (t === "TOPUP") return k("transfer_in");
  if (t === "TRANSFER" || t === "EXCHANGE") return k(amount >= 0 ? "transfer_in" : "transfer_out");
  if (t === "FEE") return k("fee");
  if (t.includes("INTEREST")) return k(amount >= 0 ? "interest" : "fee");
  if (t === "TAX") return k("withholding");
  if (/^(REWARD|CASHBACK|REFUND)$/.test(t)) return k("other");
  const inferred = inferOp(text, amount, true);
  return { op: inferred.op, known: false };
}

/** «To LAURA EJEMPLO» → «LAURA EJEMPLO» (para reconocer cuentas propias por el nombre). */
const partyOf = (description: string) =>
  cleanText(description.replace(/^(transfer )?(to|from)\s+|^(payment|transfer) from\s+|^(a|de|para|desde)\s+/i, ""));

interface Line extends StatementLine {
  ts: string;
  type: string;
  account: string;
  description: string;
  value: string;
  fee: string | null;
  started: string;
}

export const revolutPreset: Preset = {
  id: REVOLUT_SOURCE,
  label: "Revolut",
  detect(table) {
    const h = findHeader(table, ALIASES, REQUIRED, 3);
    // Tipo, estado y las dos fechas juntos son de Revolut; además, comisión, producto o saldo
    return h && h.col.completed >= 0 && (h.col.fee >= 0 || h.col.product >= 0 || h.col.balance >= 0) ? 0.95 : 0;
  },
  parse(table) {
    const h = findHeader(table, ALIASES, REQUIRED, 3)!;
    const { col } = h;
    const body = table.rows.slice(h.row + 1);
    const sample = (c: number): Cell[] => (c < 0 ? [] : body.slice(0, 200).map((r) => cellAt(r, c)));
    const decimal = guessDecimal([...sample(col.amount), ...sample(col.fee), ...sample(col.balance)]);
    const errors = rowCollector();
    const lines: Line[] = [];
    const skippedStates = new Map<string, number>();
    const skippedCurrencies = new Map<string, number>();
    const unknown = new Set<string>();

    body.forEach((r, k) => {
      const line = h.row + k + 2;
      if (isEmptyRow(r)) return;
      try {
        const state = cleanText(cellAt(r, col.state), 20).toUpperCase();
        if (!COMPLETED.test(state)) {
          skippedStates.set(state || "SIN ESTADO", (skippedStates.get(state || "SIN ESTADO") ?? 0) + 1);
          return;
        }
        const currency = cleanText(cellAt(r, col.currency), 8).toUpperCase();
        if (currency !== "EUR") {
          skippedCurrencies.set(currency || "?", (skippedCurrencies.get(currency || "?") ?? 0) + 1);
          return;
        }
        const startedRaw = cleanText(cellAt(r, col.started), 40);
        const completedRaw = cleanText(cellAt(r, col.completed), 40) || startedRaw;
        const date = parseDate(completedRaw, "ymd");
        const time = DATETIME_RE.exec(completedRaw);
        const ts = time ? `${date}T${time[2]}:${time[3]}:${time[4] ?? "00"}.000Z` : `${date}T12:00:00.000Z`;
        const value = parseAmount(cellAt(r, col.amount), decimal);
        const feeRaw = blank(cellAt(r, col.fee)) ? "0" : parseAmount(cellAt(r, col.fee), decimal);
        const fee = big(feeRaw).eq(0) ? null : big(feeRaw).abs().times(-1).toFixed();
        const balance = blank(cellAt(r, col.balance)) ? null : parseAmount(cellAt(r, col.balance), decimal);
        const product = cleanText(cellAt(r, col.product), 40);
        const account = !product || /^(current|corriente|cuenta corriente)$/i.test(product) ? "Revolut" : `Revolut · ${product}`;
        lines.push({
          line,
          date,
          ts,
          // Para cuadrar el saldo, el movimiento completo: importe más comisión
          amount: big(value).plus(big(fee ?? "0")).toFixed(),
          balance,
          type: cleanText(cellAt(r, col.type), 40).toUpperCase() || "?",
          account,
          description: cleanText(cellAt(r, col.description)) || "Revolut",
          value,
          fee,
          started: startedRaw,
        });
      } catch (e) {
        errors.fail(line, e);
      }
    });

    const chrono = chronological(lines, false).sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
    const makeId = idFactory(REVOLUT_SOURCE);
    const rows: RawTx[] = chrono.map((x) => {
      const { op, known } = opOf(x.type, Number(x.value), x.description);
      if (!known) unknown.add(x.type);
      const withParty = op === "transfer_in" || op === "transfer_out";
      const name = x.type === "EXCHANGE" ? "Cambio de divisa" : op === "card" ? cleanMerchant(x.description) : x.description;
      return {
        id: makeId([x.account, x.type, x.started, x.ts, x.description, x.value, x.fee, x.balance]),
        source: REVOLUT_SOURCE,
        account: x.account,
        ts: x.ts,
        date: x.date,
        op,
        recurring: false,
        sourceType: x.type,
        name,
        description: name === x.description ? "" : x.description,
        amount: x.value,
        fee: x.fee,
        tax: null,
        currency: "EUR",
        balance: x.balance,
        symbol: "",
        shares: null,
        price: null,
        assetClass: "",
        counterpartyName: withParty && x.type !== "EXCHANGE" && x.type !== "TOPUP" ? partyOf(x.description) : "",
        counterpartyIban: "",
        mccCode: "",
      };
    });

    const warnings: string[] = [];
    const states = [...skippedStates.values()].reduce((a, b) => a + b, 0);
    if (states) {
      warnings.push(
        `No se importan ${states} ${states === 1 ? "movimiento" : "movimientos"} sin completar (${[...skippedStates.keys()].join(", ").toLowerCase()}): solo cuentan los completados.`,
      );
    }
    const foreign = [...skippedCurrencies.values()].reduce((a, b) => a + b, 0);
    if (foreign) {
      warnings.push(
        `No se importan ${foreign} ${foreign === 1 ? "movimiento" : "movimientos"} en ${[...skippedCurrencies.keys()].join(", ")}: Cuadre trabaja en euros. Lo que pasas de euros a otra divisa ya aparece como «Cambio de divisa».`,
      );
    }
    for (const acc of new Set(chrono.map((x) => x.account))) {
      const gaps = balanceGaps(chrono.filter((x) => x.account === acc));
      if (gaps.gaps) warnings.push(`El saldo de ${acc} no cuadra en ${gaps.gaps} ${gaps.gaps === 1 ? "día" : "días"} del archivo: puede que falten movimientos.`);
    }
    const accounts = [...new Set(rows.map((r) => r.account))];
    return {
      importer: REVOLUT_SOURCE,
      source: "Revolut",
      account: accounts.join(", ") || "Revolut",
      rows,
      invalid: errors.invalid,
      invalidCount: errors.invalidCount,
      duplicatesInFile: 0,
      unknownTypes: [...unknown].sort(),
      ownIbans: [],
      warnings,
    } satisfies ImportParse;
  },
};
