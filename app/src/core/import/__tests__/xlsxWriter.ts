/**
 * Escritor mínimo de ZIP y de .xlsx SOLO para los tests: monta a medida los casos difíciles del lector
 * (textos enriquecidos, cadenas en línea, fórmulas, 1904, prefijos de espacio de nombres...) y archivos
 * hostiles (bombas ZIP, cifrados, CRC erróneo, DOCTYPE).
 */
import { crc32 } from "../zip";

const enc = (s: string | Uint8Array) => (typeof s === "string" ? new TextEncoder().encode(s) : s);

export interface ZEntry {
  name: string;
  data: string | Uint8Array;
  /** Ya comprimido con deflate: se guarda tal cual con el método 8. */
  deflated?: { raw: Uint8Array; size: number; crc: number };
}

export interface ZOptions {
  encrypted?: boolean;
  badCrc?: boolean;
}

export function zip(entries: ZEntry[], opts: ZOptions = {}): Uint8Array {
  const parts: number[] = [];
  const central: number[] = [];
  const u16 = (a: number[], v: number) => a.push(v & 0xff, (v >>> 8) & 0xff);
  const u32 = (a: number[], v: number) => {
    u16(a, v & 0xffff);
    u16(a, (v >>> 16) & 0xffff);
  };
  for (const e of entries) {
    const name = enc(e.name);
    const plain = e.deflated ? null : enc(e.data);
    const body = e.deflated ? e.deflated.raw : plain!;
    const size = e.deflated ? e.deflated.size : plain!.length;
    const crc = (e.deflated ? e.deflated.crc : crc32(plain!)) ^ (opts.badCrc ? 1 : 0);
    const method = e.deflated ? 8 : 0;
    const flags = opts.encrypted ? 1 : 0;
    const offset = parts.length;
    u32(parts, 0x04034b50);
    u16(parts, 20);
    u16(parts, flags);
    u16(parts, method);
    u32(parts, 0);
    u32(parts, crc >>> 0);
    u32(parts, body.length);
    u32(parts, size);
    u16(parts, name.length);
    u16(parts, 0);
    parts.push(...name);
    for (let i = 0; i < body.length; i++) parts.push(body[i]);
    u32(central, 0x02014b50);
    u16(central, 20);
    u16(central, 20);
    u16(central, flags);
    u16(central, method);
    u32(central, 0);
    u32(central, crc >>> 0);
    u32(central, body.length);
    u32(central, size);
    u16(central, name.length);
    u16(central, 0);
    u16(central, 0);
    u16(central, 0);
    u16(central, 0);
    u32(central, 0);
    u32(central, offset);
    central.push(...name);
  }
  const cdOffset = parts.length;
  parts.push(...central);
  u32(parts, 0x06054b50);
  u16(parts, 0);
  u16(parts, 0);
  u16(parts, entries.length);
  u16(parts, entries.length);
  u32(parts, central.length);
  u32(parts, cdOffset);
  u16(parts, 0);
  return Uint8Array.from(parts);
}

/** Comprime con deflate (CompressionStream del propio Node) para entradas de método 8. */
export async function deflate(data: string | Uint8Array): Promise<ZEntry["deflated"]> {
  const plain = enc(data);
  const stream = new Blob([plain as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  return { raw, size: plain.length, crc: crc32(plain) };
}

export interface XlsxParts {
  sheets: { name: string; xml: string }[];
  sharedStrings?: string;
  styles?: string;
  workbookPr?: string;
  /** Prefijo de espacio de nombres en los elementos («x:»), como hacen algunos generadores. */
  prefix?: string;
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const RELNS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export function xlsxEntries(p: XlsxParts): ZEntry[] {
  const x = p.prefix ?? "";
  const ns = x ? `xmlns:${x.slice(0, -1)}="http://schemas.openxmlformats.org/spreadsheetml/2006/main"` : NS;
  const rels = [
    ...p.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`),
    p.sharedStrings ? `<Relationship Id="rSst" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/>` : "",
    p.styles ? `<Relationship Id="rSty" Type="${REL}/styles" Target="/xl/styles.xml"/>` : "",
  ].join("");
  const entries: ZEntry[] = [
    {
      name: "[Content_Types].xml",
      data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    },
    {
      name: "_rels/.rels",
      data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      data: `<?xml version="1.0"?><${x}workbook ${ns} ${RELNS}>${p.workbookPr ?? ""}<${x}sheets>${p.sheets
        .map((s, i) => `<${x}sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</${x}sheets></${x}workbook>`,
    },
    { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>` },
    ...p.sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml })),
  ];
  if (p.sharedStrings) entries.push({ name: "xl/sharedStrings.xml", data: p.sharedStrings });
  if (p.styles) entries.push({ name: "xl/styles.xml", data: p.styles });
  return entries;
}

export const xlsx = (p: XlsxParts, opts: ZOptions = {}) => zip(xlsxEntries(p), opts);

/** Hoja con filas de celdas ya escritas en XML (<c ...>...</c>). */
export const sheetXml = (rows: string[][], x = "") =>
  `<?xml version="1.0"?><${x}worksheet ${x ? `xmlns:${x.slice(0, -1)}="http://schemas.openxmlformats.org/spreadsheetml/2006/main"` : NS}><${x}sheetData>${rows
    .map((cells, r) => `<${x}row r="${r + 1}">${cells.join("")}</${x}row>`)
    .join("")}</${x}sheetData></${x}worksheet>`;
