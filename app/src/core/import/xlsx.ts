/**
 * Lector de Excel moderno (.xlsx, Office Open XML): un ZIP con XML dentro. Solo valores: de una fórmula se
 * lee el resultado que Excel guardó, nunca se evalúa. Las fechas guardadas como número de serie con
 * formato de fecha salen como «AAAA-MM-DD».
 *
 * Partes que se leen: _rels/.rels → libro (xl/workbook.xml) → sus relaciones (hojas, textos compartidos y
 * estilos). Todo lo demás (gráficos, imágenes, macros) se ignora.
 */
import { ImportError } from "./bytes";
import type { Cell } from "./values";
import { excelSerialToIso } from "./values";
import { scanXml } from "./xml";
import type { XlsSheet, XlsWorkbook } from "./xls";
import { ZipReader } from "./zip";

const MAX_SHEETS = 20;
const MAX_ROWS = 200_000;
const MAX_COLS = 256;
const MAX_SLOTS = 4_000_000;
const MAX_STRINGS = 2_000_000;

const damaged = () => new ImportError("El archivo de Excel está dañado o no se puede leer.");

/** Formatos de número de Excel que son fechas (los predefinidos y cualquiera con días o años). */
const BUILTIN_DATES = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
export function isDateFormat(code: string): boolean {
  const plain = code
    .replace(/"[^"]*"/g, "") // textos literales
    .replace(/\\./g, "") // caracteres escapados
    .replace(/\[[^\]]*\]/g, "") // [Red], [$-es-ES]...
    .toLowerCase();
  return plain !== "general" && /[dy]/.test(plain);
}

/** «AB12» → columna 27 (desde 0). */
function columnOf(ref: string): number {
  let c = 0;
  let i = 0;
  for (; i < ref.length; i++) {
    const code = ref.charCodeAt(i);
    if (code < 65 || code > 90) break;
    c = c * 26 + (code - 64);
    if (c > 16384) return -1;
  }
  return i ? c - 1 : -1;
}

const parentDir = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
function resolve(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (parentDir(base) + target).split("/");
  const out: string[] = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p !== "." && p !== "") out.push(p);
  }
  return out.join("/");
}
const relsOf = (path: string) => `${parentDir(path)}_rels/${path.slice(path.lastIndexOf("/") + 1)}.rels`;

function readRels(xml: string | null): { id: string; type: string; target: string }[] {
  const out: { id: string; type: string; target: string }[] = [];
  if (!xml) return out;
  scanXml(xml, {
    open(name, a) {
      if (name === "Relationship" && a.Target && a.TargetMode !== "External") out.push({ id: a.Id ?? "", type: a.Type ?? "", target: a.Target });
    },
  });
  return out;
}

function readSharedStrings(xml: string | null): string[] {
  const out: string[] = [];
  if (!xml) return out;
  let cur: string[] | null = null;
  let inT = false;
  let phonetic = 0;
  scanXml(xml, {
    open(name) {
      if (name === "si") cur = [];
      else if (name === "rPh") phonetic++;
      else if (name === "t" && cur && !phonetic) inT = true;
    },
    close(name) {
      if (name === "si" && cur) {
        if (out.length >= MAX_STRINGS) throw damaged();
        out.push(cur.join(""));
        cur = null;
      } else if (name === "rPh") phonetic--;
      else if (name === "t") inT = false;
    },
    text(t) {
      if (inT && cur) cur.push(t);
    },
  });
  return out;
}

/** Índices de formato de celda (cellXfs) que son fechas. */
function readDateStyles(xml: string | null): Set<number> {
  const dates = new Set<number>();
  if (!xml) return dates;
  const custom = new Map<number, string>();
  let inCellXfs = false;
  let xf = 0;
  const xfFormats: number[] = [];
  scanXml(xml, {
    open(name, a) {
      if (name === "numFmt") custom.set(Number(a.numFmtId), a.formatCode ?? "");
      else if (name === "cellXfs") inCellXfs = true;
      else if (name === "xf" && inCellXfs) xfFormats[xf++] = Number(a.numFmtId ?? 0);
    },
    close(name) {
      if (name === "cellXfs") inCellXfs = false;
    },
  });
  xfFormats.forEach((id, i) => {
    const code = custom.get(id);
    if (code !== undefined ? isDateFormat(code) : BUILTIN_DATES.has(id)) dates.add(i);
  });
  return dates;
}

function readSheet(xml: string, strings: readonly string[], dateStyles: Set<number>, date1904: boolean): Cell[][] {
  const rows: Cell[][] = [];
  let r = -1;
  let c = -1;
  let type = "n";
  let style = 0;
  let value: string[] = [];
  let inV = false;
  let inInline = false;
  let inT = false;
  let inCell = false;
  let cells = 0;
  scanXml(xml, {
    open(name, a) {
      if (name === "row") {
        r = a.r ? Number(a.r) - 1 : r + 1;
        if (!Number.isInteger(r) || r < 0) throw damaged();
        c = -1;
      } else if (name === "c") {
        inCell = true;
        c = a.r ? columnOf(a.r) : c + 1;
        type = a.t ?? "n";
        style = Number(a.s ?? 0);
        value = [];
      } else if (inCell && name === "v") inV = true;
      else if (inCell && name === "is") inInline = true;
      else if (inInline && name === "t") inT = true;
    },
    text(t) {
      if (inV || inT) value.push(t);
    },
    close(name) {
      if (name === "v") inV = false;
      else if (name === "t") inT = false;
      else if (name === "is") inInline = false;
      else if (name === "c") {
        inCell = false;
        if (r < 0 || r >= MAX_ROWS || c < 0 || c >= MAX_COLS) return;
        const v = value.join("");
        let cell: Cell = null;
        switch (type) {
          case "s":
            cell = strings[Number(v)] ?? null;
            break;
          case "str":
          case "inlineStr":
            cell = v;
            break;
          case "b":
            cell = v === "1";
            break;
          case "e":
            cell = null;
            break;
          case "d":
            cell = /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
            break;
          default: {
            if (!v.trim()) break;
            const n = Number(v);
            if (!Number.isFinite(n)) break;
            cell = dateStyles.has(style) ? (excelSerialToIso(n, date1904) ?? n) : n;
          }
        }
        if (cell === null || cell === "") return;
        if (++cells > MAX_SLOTS) throw new ImportError("La hoja de Excel es demasiado grande.");
        (rows[r] ??= [])[c] = cell;
      }
    },
  });
  // Huecos como null, con un tope a la memoria (una celda suelta en la columna 255 de cada fila...)
  const out: Cell[][] = [];
  let slots = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] ?? [];
    slots += row.length + 1;
    if (slots > MAX_SLOTS) throw new ImportError("La hoja de Excel es demasiado grande.");
    out.push(Array.from({ length: row.length }, (_, j) => row[j] ?? null));
  }
  return out;
}

export async function readXlsx(bytes: Uint8Array): Promise<XlsWorkbook> {
  const zip = new ZipReader(bytes);
  if (zip.has("mimetype") && !zip.has("[Content_Types].xml")) {
    throw new ImportError("Es una hoja de LibreOffice (.ods), que aún no sé leer: guárdala como .xlsx o CSV.");
  }
  const types = await zip.text("[Content_Types].xml");
  if (types === null) throw new ImportError("Es un archivo comprimido (.zip) y no una hoja de cálculo.");
  if (!/spreadsheetml|ms-excel/i.test(types)) throw new ImportError("Es un documento de Office, pero no una hoja de cálculo.");

  const office = readRels(await zip.text("_rels/.rels")).find((x) => x.type.endsWith("/officeDocument"));
  const bookPath = office ? resolve("", office.target) : "xl/workbook.xml";
  const bookXml = await zip.text(bookPath);
  if (bookXml === null) throw damaged();

  let date1904 = false;
  const sheetRefs: { name: string; rid: string }[] = [];
  scanXml(bookXml, {
    open(name, a) {
      if (name === "workbookPr") date1904 = a.date1904 === "1" || a.date1904 === "true";
      else if (name === "sheet" && sheetRefs.length < MAX_SHEETS) sheetRefs.push({ name: a.name ?? "", rid: a.id ?? "" });
    },
  });
  const rels = readRels(await zip.text(relsOf(bookPath)));
  const target = (suffix: string) => {
    const rel = rels.find((x) => x.type.endsWith(suffix));
    return rel ? resolve(bookPath, rel.target) : null;
  };
  const sstPath = target("/sharedStrings");
  const stylesPath = target("/styles");
  const strings = readSharedStrings(sstPath ? await zip.text(sstPath) : null);
  const dateStyles = readDateStyles(stylesPath ? await zip.text(stylesPath) : null);

  const sheets: XlsSheet[] = [];
  for (const ref of sheetRefs) {
    const rel = rels.find((x) => x.id === ref.rid);
    if (!rel || !rel.type.endsWith("/worksheet")) continue; // hojas de gráfico, macros...
    const xml = await zip.text(resolve(bookPath, rel.target));
    if (xml === null) throw damaged();
    sheets.push({ name: ref.name, rows: readSheet(xml, strings, dateStyles, date1904) });
  }
  if (!sheets.length) throw new ImportError("El archivo de Excel no tiene ninguna hoja de cálculo que leer.");
  return { sheets, date1904 };
}
