/**
 * Puerta de entrada de cualquier archivo de movimientos, venga del selector de archivos o de «Compartir».
 *
 *   1. Qué es, por su contenido (no por la extensión): Excel 97-2003, texto (CSV, TSV...) u otra cosa.
 *   2. Formatos que el usuario ya enseñó a la app (mapeos guardados): se usan tal cual.
 *   3. Bancos conocidos (PRESETS): se reconocen solos por su cabecera.
 *   4. Si no, se propone un mapeo de columnas para que el usuario lo confirme.
 *
 * Cómo añadir orígenes:
 *   - Un banco que exporta una tabla (BBVA, Santander, ING, Revolut, N26...): un `Preset` (ver tr.ts,
 *     caixabank.ts) añadido a PRESETS, con su fixture inventado y sus tests.
 *   - Un estándar que no es una tabla (como Norma 43; en el futuro OFX o CAMT.053): un `DocumentImporter` en
 *     DOCUMENTS. Los que aún no se leen se reconocen y se explica qué hacer (KNOWN_FORMATS).
 * Todo ocurre en el dispositivo: aquí no hay red.
 */
import type { ImportProfile } from "../types";
import { ImportError, checkSize, decodeText, sniffContainer, type InputFile } from "./bytes";
import { caixabankPreset } from "./caixabank";
import { n26Preset } from "./n26";
import { revolutPreset } from "./revolut";
import { n43Importer } from "./n43";
import { sniffDelimiter, tokenize } from "./csv";
import { findProfile, hasStatementRows, parseWithProfile, suggestMapping, type MappingSuggestion } from "./generic";
import { trPreset } from "./tr";
import type { DocumentImporter, ImportParse, Preset, Table } from "./types";

export const PRESETS: readonly Preset[] = [trPreset, caixabankPreset, revolutPreset, n26Preset];

export type { DocumentImporter };
export const DOCUMENTS: readonly DocumentImporter[] = [n43Importer];

/** Formatos que se reconocen pero aún no se leen: mejor un mensaje claro que un mapeo imposible. */
const KNOWN_FORMATS: { name: string; test: (text: string) => boolean }[] = [
  { name: "OFX", test: (t) => /OFXHEADER\s*:|<OFX>/i.test(t.slice(0, 4096)) },
  { name: "CAMT.053 (ISO 20022)", test: (t) => /camt\.053/i.test(t.slice(0, 4096)) },
];

const SUPPORTED = "Cuadre lee exports de movimientos en CSV, Excel (.xlsx y .xls) y Norma 43";

export type Analysis =
  | { kind: "parsed"; parse: ImportParse; profile: ImportProfile | null }
  | { kind: "mapping"; table: Table; suggestion: MappingSuggestion };

/**
 * Bytes → tablas (una por hoja en un Excel). Lanza ImportError con un mensaje para el usuario. Los lectores
 * de Excel se cargan solo cuando hacen falta, para no pesar en el arranque de la app.
 */
export async function readTables(file: InputFile): Promise<Table[]> {
  checkSize(file.bytes);
  switch (sniffContainer(file.bytes)) {
    case "cfb": {
      const { readXls } = await import("./xls");
      const wb = readXls(file.bytes);
      return wb.sheets.map((s) => ({ rows: s.rows, format: "xls" as const, date1904: wb.date1904, sheetName: s.name }));
    }
    case "zip": {
      const { readXlsx } = await import("./xlsx");
      const wb = await readXlsx(file.bytes);
      return wb.sheets.map((s) => ({ rows: s.rows, format: "xlsx" as const, date1904: wb.date1904, sheetName: s.name }));
    }
    case "pdf":
      throw new ImportError(
        `Es un PDF. ${SUPPORTED}: en la app o la web de tu banco busca «Exportar» o «Descargar» y elige Excel o CSV.`,
      );
    case "binary":
      throw new ImportError(`No reconozco este archivo. ${SUPPORTED}.`);
    case "text": {
      const { text, encoding } = decodeText(file.bytes);
      if (!text.trim()) throw new ImportError("El archivo está vacío.");
      const known = KNOWN_FORMATS.find((f) => f.test(text));
      if (known) {
        throw new ImportError(`Es un fichero ${known.name}, que aún no sé leer. ${SUPPORTED}: descárgalo así desde tu banco.`);
      }
      if (/^\s*<(!doctype html|html|table|\?xml)/i.test(text)) {
        throw new ImportError(
          `Es una página web o un XML con extensión de hoja de cálculo. ${SUPPORTED}: ábrelo con una hoja de cálculo y guárdalo como CSV.`,
        );
      }
      return [{ rows: tokenize(text, sniffDelimiter(text)), format: "csv", encoding }];
    }
  }
}

/** Qué hacer con un archivo: importarlo directamente o pedir el mapeo de columnas. */
export async function analyzeFile(file: InputFile, profiles: readonly ImportProfile[]): Promise<Analysis> {
  if (DOCUMENTS.length && file.bytes.length && sniffContainer(file.bytes) === "text") {
    checkSize(file.bytes);
    const { text } = decodeText(file.bytes);
    for (const d of DOCUMENTS) if (d.detect(text) >= 0.8) return { kind: "parsed", parse: d.parse(text), profile: null };
  }
  const tables = (await readTables(file)).filter((t) => t.rows.some((r) => r.some((c) => c !== null && c !== "")));
  if (!tables.length) throw new ImportError("El archivo no contiene movimientos.");

  // Un formato que ya enseñaste a la app manda: el resultado no cambia aunque luego se añada un banco nuevo
  for (const t of tables) {
    const hit = findProfile(t, profiles);
    if (hit) return { kind: "parsed", parse: parseWithProfile(t, hit.profile, hit.headerRow), profile: hit.profile };
  }

  let best: { preset: Preset; table: Table; score: number } | null = null;
  for (const t of tables) {
    for (const preset of PRESETS) {
      const score = preset.detect(t);
      if (score > (best?.score ?? 0)) best = { preset, table: t, score };
    }
  }
  if (best && best.score >= 0.8) return { kind: "parsed", parse: best.preset.parse(best.table), profile: null };

  const table = tables.find(hasStatementRows);
  if (!table) {
    throw new ImportError(`No parece un export de movimientos: no encuentro filas con una fecha y un importe. ${SUPPORTED}.`);
  }
  return { kind: "mapping", table, suggestion: suggestMapping(table) };
}
