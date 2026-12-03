/**
 * Extractos bancarios: filas con fecha, importe y a veces el saldo tras cada movimiento, pero sin hora ni
 * un id por movimiento. Aquí se ponen en orden cronológico, reciben una marca de tiempo estable y se
 * comprueba que el saldo cuadra.
 */
import { big, type Big } from "../money";

export interface StatementLine {
  line: number; // fila en el archivo (para los errores)
  date: string;
  amount: string;
  balance: string | null;
}

/** Pares seguidos en los que saldo anterior + importe = saldo (sirve para saber el sentido del archivo). */
function chainHits(rows: readonly StatementLine[]): number {
  let hits = 0;
  for (let k = 1; k < rows.length; k++) {
    const prev = rows[k - 1].balance;
    const cur = rows[k].balance;
    if (prev !== null && cur !== null && big(prev).plus(big(rows[k].amount)).eq(big(cur))) hits++;
  }
  return hits;
}

/**
 * Del más antiguo al más reciente. Cada banco exporta en un sentido (CaixaBank: lo más reciente primero);
 * se deduce de las fechas y, si todo es del mismo día, de la cadena de saldos. Dentro de un día se respeta
 * el orden del banco.
 */
export function chronological<T extends StatementLine>(rows: readonly T[], descendingByDefault: boolean): T[] {
  if (rows.length < 2) return [...rows];
  const first = rows[0].date;
  const last = rows[rows.length - 1].date;
  let descending = descendingByDefault;
  if (first !== last) descending = first > last;
  else {
    const asc = chainHits(rows);
    const desc = chainHits([...rows].reverse());
    if (asc !== desc) descending = desc > asc;
  }
  const ordered = descending ? [...rows].reverse() : [...rows];
  // Orden estable por fecha, por si el archivo viene desordenado
  return ordered
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.date < b.r.date ? -1 : a.r.date > b.r.date ? 1 : a.i - b.i))
    .map((x) => x.r);
}

/** Hueco en la cadena de saldos: faltan movimientos después de `after` y antes de `before`. */
export interface BalanceBreak {
  after: string;
  before: string;
}

/**
 * Saltos en el saldo: días en los que el saldo no cuadra con el del día anterior más los movimientos del
 * día (faltan movimientos o alguien editó el archivo). Se compara día a día y no fila a fila porque los
 * bancos no siempre listan en orden los movimientos de un mismo día. Los días sin saldo suman sus
 * movimientos y la comprobación sigue en el siguiente día que lo traiga.
 */
export function balanceBreaks(chrono: readonly StatementLine[]): { checked: number; breaks: BalanceBreak[] } {
  let checked = 0;
  const breaks: BalanceBreak[] = [];
  let prevEnd: Big | null = null;
  let prevDate = "";
  for (let i = 0; i < chrono.length; ) {
    const day = chrono[i].date;
    let j = i;
    let total = big("0");
    const balances: Big[] = [];
    let lastBalance: Big | null = null;
    for (; j < chrono.length && chrono[j].date === day; j++) {
      total = total.plus(big(chrono[j].amount));
      const b = chrono[j].balance;
      if (b !== null) {
        balances.push(big(b));
        lastBalance = big(b);
      }
    }
    if (!lastBalance) {
      if (prevEnd) prevEnd = prevEnd.plus(total);
    } else if (prevEnd === null) prevEnd = lastBalance;
    else {
      checked++;
      const expected: Big = prevEnd.plus(total);
      if (balances.some((b) => b.eq(expected))) prevEnd = expected;
      else {
        breaks.push({ after: prevDate, before: day });
        prevEnd = lastBalance;
      }
    }
    prevDate = day;
    i = j;
  }
  return { checked, breaks };
}

/** Lo mismo, contado: para los avisos de un archivo concreto. */
export function balanceGaps(chrono: readonly StatementLine[]): { checked: number; gaps: number } {
  const r = balanceBreaks(chrono);
  return { checked: r.checked, gaps: r.breaks.length };
}

/**
 * Marca de tiempo para movimientos que solo traen la fecha: las 12:00 UTC (el mismo día en cualquier hora
 * de España) más un milisegundo por cada movimiento anterior del mismo día. Se ordenan como en el banco y
 * un mismo movimiento recibe la misma marca en cualquier export que traiga el día completo.
 */
export function noonTimestamps(chrono: readonly { date: string }[]): string[] {
  const perDay = new Map<string, number>();
  return chrono.map(({ date }) => {
    const n = perDay.get(date) ?? 0;
    perDay.set(date, n + 1);
    const [y, m, d] = date.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12) + n).toISOString();
  });
}

/** ¿Celda vacía? */
export const blank = (c: unknown) => c === null || c === undefined || (typeof c === "string" && !c.trim());
