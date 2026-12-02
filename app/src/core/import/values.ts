/**
 * Importes y fechas tal como los escriben los bancos: «1.234,56», «1,234.56», «12,34-», «(12,34)»,
 * «−12 €», celdas numéricas de Excel, «31/12/2026», «2026-12-31», «12/31/26», fechas serie de Excel...
 * Todo acaba en el formato interno: decimal exacto como texto ("-1234.56") y fecha ISO ("2026-12-31").
 */
import { DECIMAL_RE } from "../money";
import type { DateOrder, DecimalMark } from "../types";

export type Cell = string | number | boolean | null;

const MAX_ABS = 1e15;

/** Número de una celda de Excel → decimal exacto. Los importes vienen como double: se redondea a 6 decimales. */
export function numberToDecimal(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) >= MAX_ABS) throw new Error("número fuera de rango");
  const s = n.toFixed(6).replace(/\.?0+$/, "");
  return s === "-0" ? "0" : s;
}

const CURRENCY_NOISE = /(€|eur(os?)?|\$|usd|£|gbp|chf)/gi;
// Espacios de cualquier tipo, incluidos los finos y duros que usan los separadores de miles
const SPACES = /[\s    ]/g;

/** Limpia un importe escrito y devuelve signo + dígitos con el separador decimal indicado, o null si no es un número. */
function splitAmount(raw: string): { negative: boolean; body: string } | null {
  let s = raw.replace(CURRENCY_NOISE, "").replace(SPACES, "");
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true; // contabilidad: (12,34)
    s = s.slice(1, -1);
  }
  if (/^[+\-−]/.test(s)) {
    negative = negative !== /^[-−]/.test(s);
    s = s.slice(1);
  } else if (/[-−]$/.test(s)) {
    negative = !negative; // «12,34-» (algunos bancos españoles)
    s = s.slice(0, -1);
  }
  if (!/^\d[\d.,']*$/.test(s) && !/^[.,]\d+$/.test(s)) return null;
  return { negative, body: s };
}

/**
 * Separador decimal de una columna, por votación entre sus valores: «1.234,56» y «12,5» votan coma;
 * «1,234.56» y «12.5» votan punto; «1.234» es ambiguo y no vota. Sin votos: coma (formato español).
 */
export function guessDecimal(samples: readonly Cell[]): DecimalMark {
  let comma = 0;
  let dot = 0;
  for (const c of samples) {
    if (typeof c !== "string") continue;
    const parts = splitAmount(c.trim());
    if (!parts) continue;
    const s = parts.body;
    const lc = s.lastIndexOf(",");
    const ld = s.lastIndexOf(".");
    if (lc >= 0 && ld >= 0) {
      if (lc > ld) comma++;
      else dot++;
      continue;
    }
    const sep = lc >= 0 ? "," : ld >= 0 ? "." : "";
    if (!sep) continue;
    const occurrences = s.split(sep).length - 1;
    const decimals = s.length - s.lastIndexOf(sep) - 1;
    if (occurrences > 1) {
      // Varias apariciones: es el separador de miles
      if (sep === ",") dot++;
      else comma++;
    } else if (decimals !== 3) {
      if (sep === ",") comma++;
      else dot++;
    }
  }
  return dot > comma ? "." : ",";
}

/** Importe de una celda → decimal exacto ("-1234.56"). Lanza Error con un motivo legible si no es un importe. */
export function parseAmount(cell: Cell, decimal: DecimalMark): string {
  if (typeof cell === "number") return numberToDecimal(cell);
  if (typeof cell !== "string") throw new Error("importe vacío");
  const raw = cell.trim();
  if (!raw) throw new Error("importe vacío");
  const parts = splitAmount(raw);
  if (!parts) throw new Error(`importe no válido: ${raw.slice(0, 30)}`);
  // Miles estrictos (grupos de 3): con el separador decimal equivocado, «12.5» o «1,234.56» darían un
  // número 10 o 1000 veces mayor sin avisar; así esa fila sale como no válida, con su motivo
  const bad = () => new Error(`importe no válido: ${raw.slice(0, 30)}`);
  const thousands = decimal === "," ? "." : ",";
  const pieces = parts.body.replace(/'/g, "").split(decimal);
  if (pieces.length > 2) throw bad();
  const [intRaw, frac] = pieces;
  if (frac !== undefined && !/^\d+$/.test(frac)) throw bad();
  const groups = intRaw.split(thousands);
  if (groups.length > 1 && (!/^\d{1,3}$/.test(groups[0]) || groups.slice(1).some((g) => !/^\d{3}$/.test(g)))) throw bad();
  const int = groups.join("") || "0";
  if (!/^\d+$/.test(int)) throw bad();
  let s = int.replace(/^0+(?=\d)/, "");
  const f = (frac ?? "").replace(/0+$/, "");
  if (f) s = `${s}.${f}`;
  const out = parts.negative && s !== "0" ? `-${s}` : s;
  if (!DECIMAL_RE.test(out)) throw new Error(`importe fuera de rango: ${raw.slice(0, 30)}`);
  return out;
}

// ---------- Fechas ----------

const pad = (n: number) => String(n).padStart(2, "0");

/** Fecha válida entre 2000 y 2100 → "YYYY-MM-DD"; si no, null. */
export function isoDate(y: number, m: number, d: number): string | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Fecha serie de Excel (días desde 1899-12-30, o desde 1904-01-01 en libros de Mac antiguos). */
export function excelSerialToIso(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  const days = Math.floor(serial) + (date1904 ? 1462 : 0);
  const d = new Date(Date.UTC(1899, 11, 30) + days * 86_400_000);
  return isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

const ISO_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/;
const COMPACT_RE = /^(\d{4})(\d{2})(\d{2})$/;
const NUMERIC_RE = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})(?:[ T].*)?$/;

const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** Partes de una fecha escrita con día y mes numéricos (sin decidir el orden). */
function numericParts(s: string): [number, number, number] | null {
  const m = NUMERIC_RE.exec(s);
  return m ? [Number(m[1]), Number(m[2]), year(m[3])] : null;
}

/**
 * Orden día/mes de una columna: si algún primer número pasa de 12 es día-mes; si es el segundo, mes-día;
 * sin pistas, día-mes (formato español). Las fechas año-mes-día no dependen de esto.
 */
export function guessDateOrder(samples: readonly Cell[]): DateOrder {
  let dmy = 0;
  let mdy = 0;
  let ymd = 0;
  for (const c of samples) {
    if (typeof c !== "string") continue;
    const s = c.trim();
    if (ISO_RE.test(s) || COMPACT_RE.test(s)) {
      ymd++;
      continue;
    }
    const p = numericParts(s);
    if (!p) continue;
    if (p[0] > 12 && p[1] <= 12) dmy++;
    else if (p[1] > 12 && p[0] <= 12) mdy++;
  }
  if (ymd && !dmy && !mdy) return "ymd";
  return mdy > dmy ? "mdy" : "dmy";
}

/** Fecha de una celda → "YYYY-MM-DD". Lanza Error con un motivo legible. */
export function parseDate(cell: Cell, order: DateOrder, date1904 = false): string {
  if (typeof cell === "number") {
    const iso = excelSerialToIso(cell, date1904);
    if (!iso) throw new Error(`fecha no válida: ${cell}`);
    return iso;
  }
  if (typeof cell !== "string" || !cell.trim()) throw new Error("fecha vacía");
  const s = cell.trim();
  let iso: string | null = null;
  const m = ISO_RE.exec(s) ?? COMPACT_RE.exec(s);
  if (m) iso = isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  // Si se ha dicho que las fechas van con el año delante, «01/11/2026» no lo cumple: mejor avisar que adivinar
  else if (order !== "ymd") {
    const p = numericParts(s);
    if (p) iso = order === "mdy" ? isoDate(p[2], p[0], p[1]) : isoDate(p[2], p[1], p[0]);
  }
  if (!iso) throw new Error(`fecha no válida: ${s.slice(0, 20)}`);
  return iso;
}

/** ¿Parece una fecha? (para adivinar columnas cuando el archivo no tiene cabeceras) */
export function looksLikeDate(cell: Cell): boolean {
  if (typeof cell === "number") return cell > 36526 && cell < 73051; // 2000..2099 en serie de Excel
  if (typeof cell !== "string") return false;
  const s = cell.trim();
  return ISO_RE.test(s) || COMPACT_RE.test(s) || NUMERIC_RE.test(s);
}

/** ¿Parece un importe? */
export function looksLikeAmount(cell: Cell): boolean {
  if (typeof cell === "number") return Number.isFinite(cell);
  if (typeof cell !== "string" || !cell.trim()) return false;
  return splitAmount(cell.trim()) !== null && /\d/.test(cell);
}
