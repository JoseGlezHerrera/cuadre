/**
 * Estado de cada cuenta importada: hasta qué día está al día y, si el banco da el saldo tras cada
 * movimiento, si falta algún tramo entre lo importado (el saldo de un día no sale del anterior más sus
 * movimientos). Sin saldo no se puede saber, y entonces no se afirma nada: solo la fecha.
 */
import { balanceBreaks, type BalanceBreak } from "./import/statement";
import { cashDelta } from "./money";
import type { Tx } from "./types";

export interface AccountStatus {
  account: string;
  source: string; // origen del último movimiento importado
  firstDate: string;
  lastDate: string; // «al día hasta»: fecha del último movimiento importado
  count: number;
  withBalance: boolean;
  gaps: BalanceBreak[];
}

const byTs = (a: Tx, b: Tx) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.id < b.id ? -1 : 1);

export function accountStatuses(txs: readonly Tx[]): AccountStatus[] {
  const byAccount = new Map<string, Tx[]>();
  for (const t of txs) {
    const list = byAccount.get(t.account);
    if (list) list.push(t);
    else byAccount.set(t.account, [t]);
  }
  return [...byAccount]
    .map(([account, list]) => {
      const chrono = [...list].sort(byTs);
      const withBalance = chrono.some((t) => t.balance !== null);
      const gaps = withBalance
        ? balanceBreaks(chrono.map((t) => ({ line: 0, date: t.date, amount: cashDelta(t).toFixed(), balance: t.balance }))).breaks
        : [];
      const last = chrono[chrono.length - 1];
      return { account, source: last.source, firstDate: chrono[0].date, lastDate: last.date, count: chrono.length, withBalance, gaps };
    })
    .sort((a, b) => b.lastDate.localeCompare(a.lastDate) || a.account.localeCompare(b.account, "es"));
}
