/**
 * N26: exportación de movimientos en CSV (desde la web de N26; la app móvil solo da PDF). Hay dos formatos:
 *
 *   actual:   Booking Date, Value Date, Partner Name, Partner Iban, Type, Payment Reference, Account Name,
 *             Amount (EUR), Original Amount, Original Currency, Exchange Rate
 *   anterior: Date, Payee, Account number, Transaction type, Payment reference, (Category,) Amount (EUR),
 *             Amount (Foreign Currency), Type Foreign Currency, Exchange Rate
 *
 * El importe en euros ya incluye el cambio de los pagos en otra divisa. No trae saldo: el estado de la
 * cuenta solo puede decir hasta qué día está al día. Sí trae el IBAN de la otra parte, así los traspasos
 * con tus otras cuentas se reconocen solos.
 */
import type { Op, RawTx } from "../types";
import { cleanText } from "./bytes";
import { idFactory } from "./hash";
import { cellAt, findHeader, type Aliases } from "./header";
import { cleanMerchant, inferOp, validIban } from "./infer";
import { blank, chronological, noonTimestamps, type StatementLine } from "./statement";
import { isEmptyRow, rowCollector, type ImportParse, type Preset } from "./types";
import { guessDateOrder, guessDecimal, parseAmount, parseDate, type Cell } from "./values";

export const N26_SOURCE = "n26";

type Col = "date" | "valueDate" | "partner" | "iban" | "type" | "reference" | "accountName" | "amount" | "original" | "originalCurrency";
const ALIASES: Aliases<Col> = {
  date: ["booking date", "date"],
  valueDate: ["value date"],
  partner: ["partner name", "payee"],
  iban: ["partner iban", "account number"],
  type: ["type", "transaction type"],
  reference: ["payment reference"],
  accountName: ["account name"],
  amount: ["amount eur"],
  original: ["original amount", "amount foreign currency"],
  originalCurrency: ["original currency", "type foreign currency"],
};
const REQUIRED: Col[] = ["date", "partner", "type", "amount"];

function opOf(type: string, amount: number, text: string, withParty: boolean): { op: Op; known: boolean } {
  const t = type.toLowerCase();
  const k = (op: Op) => ({ op, known: true });
  if (t.includes("direct debit")) return k("direct_debit");
  if (/presentment|mastercard|maestro|card|visa/.test(t)) return k("card");
  if (/atm|cash/.test(t)) return k("cash");
  if (/credit transfer|income|incoming|deposit/.test(t)) return k("transfer_in");
  if (/transfer|outgoing/.test(t)) return k(amount >= 0 ? "transfer_in" : "transfer_out");
  if (/fee/.test(t)) return k("fee");
  if (/interest/.test(t)) return k(amount >= 0 ? "interest" : "fee");
  if (/reward|referral|cashback/.test(t)) return k("other");
  const inferred = inferOp(text, amount, withParty);
  return { op: inferred.op, known: false };
}

interface Line extends StatementLine {
  valueDate: string;
  partner: string;
  iban: string;
  type: string;
  reference: string;
  account: string;
  foreign: string;
}

export const n26Preset: Preset = {
  id: N26_SOURCE,
  label: "N26",
  detect(table) {
    const h = findHeader(table, ALIASES, REQUIRED, 3);
    if (!h) return 0;
    const keys = (table.rows[h.row] ?? []).map((c) => String(c ?? "").toLowerCase());
    // «Amount (EUR)» con «Partner Name» o con «Payee» y «Transaction type»: la forma de N26
    const current = keys.some((x) => x.includes("partner name"));
    const previous = keys.some((x) => x.includes("payee")) && keys.some((x) => x.includes("transaction type"));
    return current || previous ? 0.95 : 0;
  },
  parse(table) {
    const h = findHeader(table, ALIASES, REQUIRED, 3)!;
    const { col } = h;
    const body = table.rows.slice(h.row + 1);
    const sample = (c: number): Cell[] => (c < 0 ? [] : body.slice(0, 200).map((r) => cellAt(r, c)));
    const decimal = guessDecimal(sample(col.amount));
    const order = guessDateOrder(sample(col.date));
    const errors = rowCollector();
    const lines: Line[] = [];

    body.forEach((r, k) => {
      const line = h.row + k + 2;
      if (isEmptyRow(r)) return;
      try {
        const date = parseDate(cellAt(r, col.date), order);
        let valueDate = "";
        try {
          if (!blank(cellAt(r, col.valueDate))) valueDate = parseDate(cellAt(r, col.valueDate), order);
        } catch {
          // La fecha valor solo sirve para distinguir movimientos
        }
        const accountName = cleanText(cellAt(r, col.accountName), 60);
        const original = cleanText(cellAt(r, col.original), 20);
        const currency = cleanText(cellAt(r, col.originalCurrency), 8).toUpperCase();
        lines.push({
          line,
          date,
          valueDate,
          amount: parseAmount(cellAt(r, col.amount), decimal),
          balance: null,
          partner: cleanText(cellAt(r, col.partner)),
          iban: validIban(cleanText(cellAt(r, col.iban), 40)) ?? "",
          type: cleanText(cellAt(r, col.type), 60),
          reference: cleanText(cellAt(r, col.reference)),
          // La cuenta principal es «N26»; los Spaces, cuentas aparte
          account: !accountName || /^(main account|cuenta principal|hauptkonto)$/i.test(accountName) ? "N26" : `N26 · ${accountName}`,
          foreign: currency && currency !== "EUR" && original ? `${original} ${currency}` : "",
        });
      } catch (e) {
        errors.fail(line, e);
      }
    });

    const chrono = chronological(lines, false);
    const stamps = noonTimestamps(chrono);
    const makeId = idFactory(N26_SOURCE);
    const unknown = new Set<string>();
    const rows: RawTx[] = chrono.map((x, i) => {
      const text = x.partner || x.reference || x.type || "N26";
      const { op, known } = opOf(x.type, Number(x.amount), `${x.partner} ${x.reference}`, !!x.partner);
      if (!known && x.type) unknown.add(x.type);
      const withParty = op === "transfer_in" || op === "transfer_out" || op === "direct_debit";
      const description = [x.reference, x.foreign && `(${x.foreign})`].filter(Boolean).join(" ");
      return {
        id: makeId([x.account, x.date, x.valueDate, x.partner, x.iban, x.type, x.reference, x.amount]),
        source: N26_SOURCE,
        account: x.account,
        ts: stamps[i],
        date: x.date,
        op,
        recurring: false,
        sourceType: x.type.slice(0, 120),
        name: op === "card" ? cleanMerchant(text) : text,
        description,
        amount: x.amount,
        fee: null,
        tax: null,
        currency: "EUR",
        balance: null,
        symbol: "",
        shares: null,
        price: null,
        assetClass: "",
        counterpartyName: withParty ? x.partner : "",
        counterpartyIban: withParty ? x.iban : "",
        mccCode: "",
      };
    });
    const accounts = [...new Set(rows.map((r) => r.account))];
    return {
      importer: N26_SOURCE,
      source: "N26",
      account: accounts.join(", ") || "N26",
      rows,
      invalid: errors.invalid,
      invalidCount: errors.invalidCount,
      duplicatesInFile: 0,
      unknownTypes: [...unknown].sort(),
      ownIbans: [],
      warnings: [],
    } satisfies ImportParse;
  },
};
