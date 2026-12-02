/** CSV: tokenizador RFC 4180 y detección del separador. */
import { ImportError } from "./bytes";

export const MAX_ROWS = 200_000;
export const MAX_FIELDS = 64;
const MAX_FIELD_LEN = 4000;

export class CsvError extends ImportError {}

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

export const DELIMITERS = [";", ",", "\t", "|"] as const;

/**
 * Separador más probable: el que parte las primeras líneas en el mismo número de columnas (≥ 2) más
 * veces. Las comillas cuentan (un «1.234,56» entre comillas no confunde a la coma).
 */
export function sniffDelimiter(text: string): string {
  // Muestra: primeras ~40 líneas, cortando en un salto de línea para no partir un campo entrecomillado
  let sample = text.slice(0, 64 * 1024);
  const lines = sample.split(/\r?\n/);
  if (lines.length > 40) sample = lines.slice(0, 40).join("\n");
  let best: { d: string; score: number } = { d: ",", score: -1 };
  for (const d of DELIMITERS) {
    let rows: string[][];
    try {
      rows = tokenize(sample, d).filter((r) => r.some((v) => v.trim()));
    } catch {
      continue;
    }
    if (!rows.length) continue;
    const counts = new Map<number, number>();
    for (const r of rows) counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
    let mode = 1;
    let freq = 0;
    for (const [len, f] of counts) if (len > 1 && (f > freq || (f === freq && len > mode))) [mode, freq] = [len, f];
    if (mode < 2) continue;
    // Constancia de columnas primero; a igualdad, más columnas
    const score = (freq / rows.length) * 1000 + mode;
    if (score > best.score) best = { d, score };
  }
  return best.d;
}
