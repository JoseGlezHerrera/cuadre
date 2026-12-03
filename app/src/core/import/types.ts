import type { RawTx } from "../types";
import type { Cell } from "./values";

/** Un archivo ya leído como tabla (CSV o primera hoja de un Excel), antes de interpretar nada. */
export interface Table {
  rows: Cell[][];
  format: "csv" | "xls" | "xlsx";
  delimiter?: string; // solo CSV
  encoding?: string; // solo CSV
  date1904?: boolean; // solo Excel
  sheetName?: string; // solo Excel
}

/** Resultado de un importador: movimientos canónicos y todo lo que el informe de importación necesita. */
export interface ImportParse {
  importer: string; // tr | caixabank | csv
  source: string; // nombre para el usuario: «Trade Republic», «CaixaBank», el nombre de un formato guardado
  account: string;
  rows: RawTx[];
  invalid: { line: number; reason: string }[]; // primeras 50
  invalidCount: number;
  duplicatesInFile: number;
  unknownTypes: string[]; // códigos o conceptos que el importador no sabe traducir
  ownIbans: string[]; // cuentas del propio usuario que aparecen en el archivo: se marcan como suyas
  warnings: string[];
}

/** Un banco o formato conocido: se reconoce solo y sabe convertir su tabla en movimientos canónicos. */
export interface Preset {
  id: string;
  label: string;
  /** Seguridad de que el archivo es suyo: 0 = no; 1 = seguro. */
  detect(table: Table): number;
  parse(table: Table): ImportParse;
}

/** Formato de texto que no es una tabla (Norma 43; en el futuro OFX, CAMT.053...). */
export interface DocumentImporter {
  id: string;
  label: string;
  /** Seguridad de que el texto es de este formato: 0 = no; 1 = seguro. */
  detect(text: string): number;
  parse(text: string): ImportParse;
}

export const MAX_INVALID_SHOWN = 50;

/** Acumula filas válidas y errores por fila (sin que un error tumbe la importación entera). */
export function rowCollector() {
  const invalid: ImportParse["invalid"] = [];
  let invalidCount = 0;
  return {
    invalid,
    get invalidCount() {
      return invalidCount;
    },
    fail(line: number, e: unknown) {
      invalidCount++;
      if (invalid.length < MAX_INVALID_SHOWN) invalid.push({ line, reason: (e as Error).message || "fila no válida" });
    },
  };
}

export const isEmptyRow = (r: readonly Cell[] | undefined) =>
  !r || r.every((v) => v === null || v === "" || (typeof v === "string" && !v.trim()));
