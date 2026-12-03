/**
 * Norma 43: cuaderno 43 de AEB, CECA y UNACC, «Información normalizada de cuenta corriente» (junio 2012).
 * Casi cualquier banco español lo exporta («Fichero Norma 43», «Cuaderno 43», «AEB43», «CSB43»).
 *
 * Registros de 80 caracteres; las posiciones (de 1 a 80) son las del cuaderno:
 *   11  cabecera de cuenta: entidad 3-6, oficina 7-10, cuenta 11-20, fechas 21-26 y 27-32 (AAMMDD),
 *       signo del saldo 33 (1 deudor, 2 acreedor), saldo inicial 34-47, divisa 48-50 (ISO 4217 numérico)
 *   22  movimiento: fecha operación 11-16, fecha valor 17-22, concepto común 23-24, concepto propio 25-27,
 *       debe/haber 28 (1 debe, 2 haber), importe 29-42, documento 43-52, referencias 53-64 y 65-80
 *   23  conceptos complementarios (hasta 5 por movimiento): dato 3-4, conceptos 5-42 y 43-80
 *   24  equivalencia de divisa (opcional): se ignora
 *   33  final de cuenta: apuntes e importes al debe 21-25 y 26-39, al haber 40-44 y 45-58, signo del
 *       saldo final 59, saldo final 60-73, divisa 74-76
 *   88  fin de fichero: número de registros 21-26 (todos menos el propio 88)
 * Importes en céntimos (12 enteros y 2 decimales, sin coma). Puede haber varias cuentas en un fichero.
 *
 * El fichero trae el saldo inicial y el final de cada cuenta: se comprueba que saldo inicial + movimientos
 * = saldo final (y los totales del registro 33). Si no cuadra se importa igualmente, pero se avisa.
 */
import { big, type Big } from "../money";
import type { Op, RawTx } from "../types";
import { cleanText } from "./bytes";
import { idFactory } from "./hash";
import { cleanMerchant, ibanFromCcc, inferOp } from "./infer";
import { chronological, noonTimestamps, type StatementLine } from "./statement";
import { rowCollector, type DocumentImporter, type ImportParse } from "./types";
import { isoDate } from "./values";

export const N43_SOURCE = "n43";

/** Conceptos comunes (anexo del cuaderno). */
const COMMON: Record<string, string> = {
  "01": "Talones y reintegros",
  "02": "Abonarés, entregas e ingresos",
  "03": "Domiciliaciones, recibos y pagos por su cuenta",
  "04": "Giros, transferencias, traspasos y cheques",
  "05": "Amortizaciones de préstamos y créditos",
  "06": "Remesas de efectos",
  "07": "Suscripciones, dividendos pasivos y canjes",
  "08": "Dividendos, cupones, primas y amortizaciones",
  "09": "Operaciones de bolsa y compraventa de valores",
  "10": "Cheques de gasolina",
  "11": "Cajeros automáticos",
  "12": "Tarjetas de crédito y débito",
  "13": "Operaciones con el extranjero",
  "14": "Devoluciones e impagados",
  "15": "Nóminas y seguros sociales",
  "16": "Timbres, corretajes y pólizas",
  "17": "Intereses, comisiones, custodia, gastos e impuestos",
  "98": "Anulaciones y correcciones de asientos",
  "99": "Varios",
};

/** Código de entidad → nombre corto, para llamar a la cuenta como la conoce el usuario. */
const BANKS: Record<string, string> = {
  "0019": "Deutsche Bank",
  "0030": "Santander",
  "0049": "Santander",
  "0073": "Openbank",
  "0075": "Santander",
  "0081": "Sabadell",
  "0128": "Bankinter",
  "0182": "BBVA",
  "0186": "Mediolanum",
  "0239": "EVO Banco",
  "1465": "ING",
  "1491": "Triodos Bank",
  "2038": "CaixaBank",
  "2080": "Abanca",
  "2085": "Ibercaja",
  "2095": "Kutxabank",
  "2100": "CaixaBank",
  "2103": "Unicaja",
  "3035": "Laboral Kutxa",
  "3058": "Cajamar",
};

const CURRENCIES: Record<string, string> = {
  "978": "EUR",
  "840": "USD",
  "826": "GBP",
  "756": "CHF",
  "124": "CAD",
  "036": "AUD",
  "392": "JPY",
  "752": "SEK",
  "578": "NOK",
  "208": "DKK",
  "985": "PLN",
};

const RECORD_RE = /^(11|22|23|24|33|88)/;

/** Campo por posiciones del cuaderno (de 1 a 80, ambas incluidas). */
const field = (line: string, from: number, to: number) => line.slice(from - 1, to);

class LineError extends Error {}

function digits(line: string, from: number, to: number, what: string): string {
  const v = field(line, from, to);
  if (!/^\d+$/.test(v)) throw new LineError(`${what} no válido`);
  return v;
}

function date(line: string, from: number, what: string): string {
  const v = digits(line, from, from + 5, what);
  const iso = isoDate(2000 + Number(v.slice(0, 2)), Number(v.slice(2, 4)), Number(v.slice(4, 6)));
  if (!iso) throw new LineError(`${what} no válida: ${v}`);
  return iso;
}

/** 14 posiciones en céntimos, con la clave 1 = negativo (debe/deudor), 2 = positivo. */
function amount(line: string, signAt: number, from: number, what: string): Big {
  const sign = field(line, signAt, signAt);
  if (sign !== "1" && sign !== "2") throw new LineError(`clave debe/haber no válida en ${what}`);
  const v = big(digits(line, from, from + 13, what)).div(100);
  return sign === "1" ? v.times(-1) : v;
}

/** Operación: el concepto común manda; el texto solo afina los que no dicen qué son. */
function opOf(common: string, value: Big, text: string): { op: Op; known: boolean } {
  const n = value.toNumber();
  const k = (op: Op) => ({ op, known: true });
  switch (common) {
    case "01":
    case "02":
    case "11":
      return k("cash");
    case "03":
      return k("direct_debit");
    case "04":
    case "15":
      return k(n >= 0 ? "transfer_in" : "transfer_out");
    case "07":
    case "09":
      return k("invest_other");
    case "08":
      return k(n >= 0 ? "dividend" : "invest_other");
    case "10":
    case "12":
      return k("card");
    case "16":
      return k("fee");
    case "17":
      if (n > 0) return k("interest");
      return k(/\b(RETENC|IRPF)/i.test(text) ? "withholding" : "fee");
  }
  // 05, 06, 13, 14, 98, 99 y códigos desconocidos: por el texto, sin suponer que un cargo es una compra
  const inferred = inferOp(text, n, true);
  return { op: inferred.op, known: inferred.known || common in COMMON };
}

interface Movement extends StatementLine {
  valueDate: string;
  common: string;
  own: string;
  value: Big;
  doc: string;
  ref1: string;
  ref2: string;
  concepts: string[];
}

interface Account {
  line: number;
  entity: string;
  office: string;
  number: string;
  opening: Big;
  currency: string;
  movements: Movement[];
  invalid: number; // líneas de esta cuenta que no se han podido leer
  closed: boolean; // ha llegado su registro 33
  reliable: boolean; // el saldo final cuadra: se puede dar el saldo tras cada movimiento
}

export function parseN43(text: string): ImportParse {
  const errors = rowCollector();
  const warnings: string[] = [];
  const accounts: Account[] = [];
  let acc: Account | null = null;
  let mov: Movement | null = null;
  let records = 0;
  let declaredRecords: number | null = null;
  let ended = false;

  const lines = text.split(/\r\n|\r|\n/);
  lines.forEach((raw, i) => {
    const ln = i + 1;
    if (!raw.trim()) return;
    // Algunos bancos recortan los espacios del final: se rellena hasta 80
    const line = raw.replace(/\s+$/, "").padEnd(80, " ");
    try {
      if (line.length > 80) throw new LineError("registro de más de 80 caracteres");
      if (ended) throw new LineError("hay datos después del fin de fichero (88)");
      const code = line.slice(0, 2);
      if (code !== "88") records++;
      switch (code) {
        case "11": {
          if (acc && !acc.closed) warnings.push(`A la cuenta ···${acc.number.slice(-4)} le falta el registro final (33).`);
          acc = {
            line: ln,
            entity: digits(line, 3, 6, "entidad"),
            office: digits(line, 7, 10, "oficina"),
            number: digits(line, 11, 20, "número de cuenta"),
            opening: amount(line, 33, 34, "saldo inicial"),
            currency: CURRENCIES[field(line, 48, 50)] ?? "XXX",
            movements: [],
            invalid: 0,
            closed: false,
            reliable: false,
          };
          date(line, 21, "fecha inicial");
          date(line, 27, "fecha final");
          accounts.push(acc);
          mov = null;
          break;
        }
        case "22": {
          if (!acc || acc.closed) throw new LineError("movimiento fuera de una cuenta (falta el registro 11)");
          const value = amount(line, 28, 29, "importe");
          mov = {
            line: ln,
            date: date(line, 11, "fecha de operación"),
            valueDate: date(line, 17, "fecha valor"),
            common: digits(line, 23, 24, "concepto común"),
            own: field(line, 25, 27).trim(),
            value,
            amount: value.toFixed(),
            balance: null,
            doc: field(line, 43, 52).trim(),
            ref1: field(line, 53, 64).trim(),
            ref2: field(line, 65, 80).trim(),
            concepts: [],
          };
          acc.movements.push(mov);
          break;
        }
        case "23": {
          if (!mov) throw new LineError("concepto complementario sin movimiento (falta el registro 22)");
          if (mov.concepts.length >= 10) throw new LineError("más de 5 registros complementarios en un movimiento");
          mov.concepts.push(field(line, 5, 42), field(line, 43, 80));
          break;
        }
        case "24":
          if (!mov) throw new LineError("equivalencia de divisa sin movimiento (falta el registro 22)");
          break;
        case "33": {
          if (!acc || acc.closed) throw new LineError("final de cuenta sin cabecera (falta el registro 11)");
          const a: Account = acc;
          a.closed = true;
          mov = null;
          const tail = `···${a.number.slice(-4)}`;
          if (`${digits(line, 3, 6, "entidad")}${digits(line, 7, 10, "oficina")}${digits(line, 11, 20, "cuenta")}` !== `${a.entity}${a.office}${a.number}`) {
            warnings.push(`El final de la cuenta ${tail} no corresponde a su cabecera.`);
          }
          const debits = a.movements.filter((m) => m.value.lt(0));
          const credits = a.movements.filter((m) => m.value.gte(0));
          const sum = (ms: Movement[]) => ms.reduce((s, m) => s.plus(m.value.abs()), big("0"));
          const closing = amount(line, 59, 60, "saldo final");
          const totalsOk =
            Number(digits(line, 21, 25, "apuntes al debe")) === debits.length &&
            big(digits(line, 26, 39, "total debe")).div(100).eq(sum(debits)) &&
            Number(digits(line, 40, 44, "apuntes al haber")) === credits.length &&
            big(digits(line, 45, 58, "total haber")).div(100).eq(sum(credits));
          const computed = a.movements.reduce((s, m) => s.plus(m.value), a.opening);
          a.reliable = computed.eq(closing) && totalsOk && !a.invalid;
          if (!a.reliable) {
            warnings.push(
              `El saldo de la cuenta ${tail} no cuadra: el fichero dice ${closing.toFixed(2)} y los movimientos dan ${computed.toFixed(2)}. Puede que falten movimientos o que el archivo esté dañado.`,
            );
          }
          break;
        }
        case "88":
          declaredRecords = Number(digits(line, 21, 26, "número de registros"));
          ended = true;
          break;
        default:
          throw new LineError(`tipo de registro desconocido: ${cleanText(code, 2)}`);
      }
    } catch (e) {
      if (!(e instanceof LineError)) throw e;
      if (acc && !acc.closed) acc.invalid++;
      // Un 23 suelto o un 22 roto no deben pegar sus conceptos al movimiento anterior
      if (/^2[23]/.test(raw)) mov = null;
      errors.fail(ln, e);
    }
  });

  const open = accounts.filter((a) => !a.closed);
  for (const a of open) warnings.push(`A la cuenta ···${a.number.slice(-4)} le falta el registro final (33): el archivo puede estar cortado.`);
  if (!ended && accounts.length && !open.length) warnings.push("Falta el registro de fin de fichero (88): el archivo puede estar cortado.");
  if (declaredRecords !== null && declaredRecords !== records) {
    warnings.push(`El fichero dice tener ${declaredRecords} registros y tiene ${records}: puede estar incompleto.`);
  }

  const rows: RawTx[] = [];
  const ownIbans: string[] = [];
  const names: string[] = [];
  const unknown = new Set<string>();
  const foreign = new Set<string>();
  for (const a of accounts) {
    const iban = ibanFromCcc(a.entity, a.office, a.number);
    const bank = BANKS[a.entity] ?? `Banco ${a.entity}`;
    const account = `${bank} ···${a.number.slice(-4)}`;
    if (iban) ownIbans.push(iban);
    names.push(account);
    if (a.currency !== "EUR") foreign.add(a.currency);
    // Del más antiguo al más reciente; el saldo tras cada movimiento sale del saldo inicial del fichero, y
    // solo si el final cuadra (si no, mejor sin saldo que con uno inventado)
    const chrono = chronological(a.movements, false);
    let balance = a.opening;
    for (const m of chrono) {
      balance = balance.plus(m.value);
      m.balance = a.reliable ? balance.toFixed() : null;
    }
    const stamps = noonTimestamps(chrono);
    const makeId = idFactory(N43_SOURCE);
    chrono.forEach((m, i) => {
      const text = cleanText(m.concepts.map((c) => c.trim()).filter(Boolean).join(" ")) || COMMON[m.common] || "Movimiento";
      const { op, known } = opOf(m.common, m.value, text);
      if (!known) unknown.add(`Concepto común ${m.common}`);
      rows.push({
        id: makeId([iban ?? `${a.entity}${a.office}${a.number}`, m.date, m.valueDate, m.common, m.own, m.amount, m.doc, m.ref1, m.ref2, text]),
        source: N43_SOURCE,
        account,
        ts: stamps[i],
        date: m.date,
        op,
        recurring: false,
        sourceType: `${m.common} · ${COMMON[m.common] ?? "concepto desconocido"}`.slice(0, 120),
        name: op === "card" ? cleanMerchant(text) : text,
        description: op === "card" ? text : "",
        amount: m.amount,
        fee: null,
        tax: null,
        currency: a.currency,
        balance: m.balance,
        symbol: "",
        shares: null,
        price: null,
        assetClass: "",
        counterpartyName: "",
        counterpartyIban: "",
        mccCode: "",
      });
    });
  }
  if (foreign.size) warnings.push(`Hay cuentas en ${[...foreign].join(", ")}: la app las suma como si fueran euros.`);

  return {
    importer: N43_SOURCE,
    source: "Norma 43",
    account: names.join(", ") || "Norma 43",
    rows,
    invalid: errors.invalid,
    invalidCount: errors.invalidCount,
    duplicatesInFile: 0,
    unknownTypes: [...unknown].sort(),
    ownIbans,
    warnings,
  };
}

export const n43Importer: DocumentImporter = {
  id: N43_SOURCE,
  label: "Norma 43",
  /**
   * Por el contenido: empieza por una cabecera de cuenta (11) y casi todo son registros de 80 caracteres
   * 11, 22, 23, 24, 33 u 88 (una línea dañada no impide reconocerlo: se informa al importar).
   */
  detect(text) {
    const lines = text.split(/\r\n|\r|\n/, 400).filter((l) => l.trim());
    if (lines.length < 2 || !/^11\d{18}/.test(lines[0])) return 0;
    if (!lines.some((l) => /^(22|33)/.test(l))) return 0;
    const ok = lines.filter((l) => RECORD_RE.test(l) && l.replace(/\s+$/, "").length <= 80).length;
    return ok / lines.length >= 0.9 ? 0.95 : 0;
  },
  parse: parseN43,
};
