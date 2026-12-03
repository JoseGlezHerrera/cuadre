/** Cabeceras de los presets: localizar la fila de títulos y la columna de cada campo por sus nombres. */
import { normKey } from "./bytes";
import type { Table } from "./types";
import type { Cell } from "./values";

export type Aliases<K extends string> = Record<K, readonly string[]>;

export interface Header<K extends string> {
  row: number;
  col: Record<K, number>; // -1 si la columna no está
}

/**
 * Primera fila (de las `scan` primeras) que tiene todas las columnas `required`. Los nombres se comparan
 * normalizados: sin acentos, mayúsculas ni signos («Amount (EUR)» = «amount eur»).
 */
export function findHeader<K extends string>(table: Table, aliases: Aliases<K>, required: readonly K[], scan = 5): Header<K> | null {
  const limit = Math.min(table.rows.length, scan);
  for (let r = 0; r < limit; r++) {
    const keys = (table.rows[r] ?? []).map(normKey);
    const col = {} as Record<K, number>;
    for (const k of Object.keys(aliases) as K[]) col[k] = keys.findIndex((x) => aliases[k].includes(x));
    if (required.every((k) => col[k] >= 0)) return { row: r, col };
  }
  return null;
}

/** Celda de una columna (null si la columna no está). */
export const cellAt = (row: readonly Cell[], col: number): Cell => (col < 0 ? null : (row[col] ?? null));
