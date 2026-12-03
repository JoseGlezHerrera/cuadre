/**
 * Lector de Excel 97-2003 (.xls): contenedor OLE2/CFB ([MS-CFB]) y registros BIFF8 ([MS-XLS]).
 *
 * Solo lo necesario para leer celdas: texto (tabla SST, también partida en registros CONTINUE), números
 * (NUMBER, RK, MULRK), resultados de fórmulas y booleanos. Sin dependencias y a prueba de archivos
 * hostiles: cada desplazamiento se comprueba contra el tamaño real, las cadenas de sectores detectan
 * bucles y el trabajo total está acotado por el tamaño del archivo.
 */
import { ImportError, MAX_FILE_BYTES } from "./bytes";
import type { Cell } from "./values";

export interface XlsSheet {
  name: string;
  rows: Cell[][];
}
export interface XlsWorkbook {
  sheets: XlsSheet[];
  date1904: boolean;
}

const MAX_ROWS = 200_000;
const MAX_COLS = 256;
const MAX_CELLS = 2_000_000;
// Celdas de la tabla resultante, contando los huecos: una celda suelta en la columna 255 de cada fila
// convertiría un archivo de 1 MB en 16 millones de huecos en memoria
const MAX_SLOTS = 4_000_000;

const damaged = () => new ImportError("El archivo de Excel está dañado o no se puede leer.");

// ---------- Contenedor OLE2 / CFB ----------

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const NOSTREAM = 0xffffffff;
const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

interface DirEntry {
  name: string;
  type: number; // 1 almacén, 2 flujo, 5 raíz
  start: number;
  size: number;
}

/** Extrae el primer flujo cuyo nombre esté en `names` (sin distinguir mayúsculas). */
export function readCfbStream(buf: Uint8Array, names: readonly string[]): Uint8Array {
  if (buf.length < 512 || !SIGNATURE.every((v, i) => buf[i] === v)) throw damaged();
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u32 = (o: number) => dv.getUint32(o, true);
  const major = dv.getUint16(26, true);
  const sectorShift = dv.getUint16(30, true);
  const miniShift = dv.getUint16(32, true);
  if (!((major === 3 && sectorShift === 9) || (major === 4 && sectorShift === 12)) || miniShift !== 6) throw damaged();
  const sectorSize = 1 << sectorShift;
  const miniSize = 1 << miniShift;
  const nFat = u32(44);
  const firstDir = u32(48);
  const miniCutoff = u32(56);
  const firstMiniFat = u32(60);
  const nMiniFat = u32(64);
  const firstDifat = u32(68);
  const nDifat = u32(72);
  // Sectores que caben en el archivo (el sector n empieza en (n + 1) * sectorSize)
  const sectorCount = Math.floor((buf.length - sectorSize) / sectorSize) + (buf.length % sectorSize ? 1 : 0);
  if (nFat === 0 || nFat > sectorCount) throw damaged();

  const sector = (n: number): Uint8Array => {
    if (n >= sectorCount) throw damaged();
    const off = (n + 1) * sectorSize;
    if (off >= buf.length) throw damaged();
    return buf.subarray(off, Math.min(off + sectorSize, buf.length));
  };
  const sectorU32 = (n: number, i: number): number => {
    const s = sector(n);
    if (i * 4 + 4 > s.length) throw damaged();
    return new DataView(s.buffer, s.byteOffset, s.byteLength).getUint32(i * 4, true);
  };

  // FAT: sus sectores vienen del DIFAT (109 en la cabecera y el resto encadenados)
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < nFat; i++) fatSectors.push(u32(76 + i * 4));
  const perDifat = sectorSize / 4 - 1;
  let difat = firstDifat;
  const seenDifat = new Set<number>();
  while (fatSectors.length < nFat) {
    if (difat === ENDOFCHAIN || difat === FREESECT || seenDifat.has(difat) || seenDifat.size > nDifat) throw damaged();
    seenDifat.add(difat);
    for (let i = 0; i < perDifat && fatSectors.length < nFat; i++) fatSectors.push(sectorU32(difat, i));
    difat = sectorU32(difat, perDifat);
  }
  const perSector = sectorSize / 4;
  const fat = new Uint32Array(fatSectors.length * perSector);
  fatSectors.forEach((s, k) => {
    for (let i = 0; i < perSector; i++) fat[k * perSector + i] = sectorU32(s, i);
  });

  const chain = (start: number, table: Uint32Array, limit: number): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== ENDOFCHAIN; s = table[s]) {
      if (s >= table.length || seen.has(s) || out.length >= limit) throw damaged();
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  const readChain = (start: number, size: number): Uint8Array => {
    if (size > MAX_FILE_BYTES) throw damaged();
    const sectors = chain(start, fat, sectorCount);
    if (sectors.length * sectorSize < size) throw damaged();
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((s, i) => out.set(sector(s), i * sectorSize));
    return out.subarray(0, size);
  };

  // Directorio: entradas de 128 bytes
  const dirSectors = chain(firstDir, fat, sectorCount);
  const entries: DirEntry[] = [];
  for (const s of dirSectors) {
    const sec = sector(s);
    const sdv = new DataView(sec.buffer, sec.byteOffset, sec.byteLength);
    for (let o = 0; o + 128 <= sec.length; o += 128) {
      const nameLen = sdv.getUint16(o + 64, true);
      const type = sec[o + 66];
      if (type === 0 || nameLen < 2 || nameLen > 64) {
        entries.push({ name: "", type: 0, start: 0, size: 0 });
        continue;
      }
      let name = "";
      for (let i = 0; i < nameLen / 2 - 1; i++) name += String.fromCharCode(sdv.getUint16(o + i * 2, true));
      const sizeHigh = major === 4 ? sdv.getUint32(o + 124, true) : 0;
      if (sizeHigh) throw damaged();
      entries.push({ name, type, start: sdv.getUint32(o + 116, true), size: sdv.getUint32(o + 120, true) });
    }
  }
  const root = entries[0];
  if (!root || root.type !== 5) throw damaged();
  const wanted = names.map((n) => n.toLowerCase());
  // Un .xlsx o .xls con contraseña es un contenedor OLE2 con el libro cifrado dentro
  if (entries.some((e) => e.type === 2 && e.name === "EncryptedPackage")) throw new ImportError("El archivo está protegido con contraseña: quítasela en Excel o exporta los movimientos en CSV.");
  const target = entries.find((e) => e.type === 2 && wanted.includes(e.name.toLowerCase()));
  if (!target) throw new ImportError("El archivo de Excel no tiene ninguna hoja de cálculo que leer.");
  if (target.size === 0) throw damaged();

  if (target.size >= miniCutoff) return readChain(target.start, target.size);

  // Flujos pequeños: van en el «mini flujo» (sectores de 64 bytes dentro del flujo de la raíz)
  if (root.start === NOSTREAM || nMiniFat === 0) throw damaged();
  const miniStream = readChain(root.start, root.size);
  const miniFatSectors = chain(firstMiniFat, fat, sectorCount);
  if (miniFatSectors.length < nMiniFat) throw damaged();
  const miniFat = new Uint32Array(miniFatSectors.length * perSector);
  miniFatSectors.forEach((s, k) => {
    for (let i = 0; i < perSector; i++) miniFat[k * perSector + i] = sectorU32(s, i);
  });
  const miniSectors = chain(target.start, miniFat, Math.ceil(miniStream.length / miniSize));
  if (miniSectors.length * miniSize < target.size) throw damaged();
  const out = new Uint8Array(miniSectors.length * miniSize);
  miniSectors.forEach((m, i) => {
    const off = m * miniSize;
    if (off + miniSize > miniStream.length) throw damaged();
    out.set(miniStream.subarray(off, off + miniSize), i * miniSize);
  });
  return out.subarray(0, target.size);
}

// ---------- Registros BIFF8 ----------

const R = {
  BOF: 0x0809,
  EOF: 0x000a,
  BOUNDSHEET: 0x0085,
  DATEMODE: 0x0022,
  SST: 0x00fc,
  CONTINUE: 0x003c,
  LABELSST: 0x00fd,
  LABEL: 0x0204,
  RSTRING: 0x00d6,
  NUMBER: 0x0203,
  RK: 0x027e,
  MULRK: 0x00bd,
  FORMULA: 0x0006,
  STRING: 0x0207,
  BOOLERR: 0x0205,
  FILEPASS: 0x002f,
} as const;

interface Rec {
  type: number;
  data: Uint8Array;
  next: number; // posición del registro siguiente
}

function recordAt(s: Uint8Array, pos: number): Rec | null {
  if (pos + 4 > s.length) return null;
  const type = s[pos] | (s[pos + 1] << 8);
  const len = s[pos + 2] | (s[pos + 3] << 8);
  if (len > 8224 || pos + 4 + len > s.length) throw damaged();
  return { type, data: s.subarray(pos + 4, pos + 4 + len), next: pos + 4 + len };
}

/**
 * Lector sobre varios segmentos (un registro y sus CONTINUE). Los enteros cruzan los límites sin más;
 * los caracteres de una cadena, al saltar de segmento, empiezan con un byte de opciones que dice si
 * siguen en 8 o en 16 bits ([MS-XLS] 2.5.293), igual que lo hace Excel.
 */
class SegmentReader {
  private seg = 0;
  private pos = 0;
  private readonly segs: Uint8Array[];
  constructor(segs: Uint8Array[]) {
    this.segs = segs;
  }

  private ensure(): void {
    while (this.seg < this.segs.length && this.pos >= this.segs[this.seg].length) {
      this.seg++;
      this.pos = 0;
    }
    if (this.seg >= this.segs.length) throw damaged();
  }
  u8(): number {
    this.ensure();
    return this.segs[this.seg][this.pos++];
  }
  u16(): number {
    return this.u8() | (this.u8() << 8);
  }
  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }
  skip(n: number): void {
    if (n < 0 || n > MAX_FILE_BYTES) throw damaged();
    while (n > 0) {
      this.ensure();
      const take = Math.min(n, this.segs[this.seg].length - this.pos);
      this.pos += take;
      n -= take;
    }
  }
  chars(count: number, highByte: boolean): string {
    let out = "";
    let wide = highByte;
    let left = count;
    while (left > 0) {
      if (this.seg >= this.segs.length) throw damaged();
      const seg = this.segs[this.seg];
      if (this.pos >= seg.length) {
        // La cadena sigue en el siguiente CONTINUE, que empieza con su propio byte de opciones
        this.seg++;
        this.pos = 0;
        if (this.seg >= this.segs.length || !this.segs[this.seg].length) throw damaged();
        wide = (this.segs[this.seg][this.pos++] & 1) === 1;
        continue;
      }
      if (wide) {
        const n = Math.min(left, (seg.length - this.pos) >> 1);
        if (n === 0) throw damaged(); // un carácter de 16 bits partido entre dos registros
        for (let i = 0; i < n; i++) out += String.fromCharCode(seg[this.pos + 2 * i] | (seg[this.pos + 2 * i + 1] << 8));
        this.pos += n * 2;
        left -= n;
      } else {
        const n = Math.min(left, seg.length - this.pos);
        for (let i = 0; i < n; i++) out += String.fromCharCode(seg[this.pos + i]); // «compressed»: latin-1
        this.pos += n;
        left -= n;
      }
    }
    return out;
  }
  /** XLUnicodeRichExtendedString (SST) o XLUnicodeString (sin rich/ext). */
  unicodeString(): string {
    const cch = this.u16();
    const flags = this.u8();
    const runs = flags & 0x08 ? this.u16() : 0;
    const ext = flags & 0x04 ? this.u32() : 0;
    const s = this.chars(cch, (flags & 1) === 1);
    this.skip(runs * 4);
    this.skip(ext);
    return s;
  }
}

/** Valor RK: entero de 30 bits o los 30 bits altos de un double, opcionalmente entre 100. */
export function decodeRk(rk: number): number {
  let v: number;
  if (rk & 2) v = rk >> 2;
  else {
    const dv = new DataView(new ArrayBuffer(8));
    dv.setUint32(4, rk & 0xfffffffc, true);
    v = dv.getFloat64(0, true);
  }
  return rk & 1 ? v / 100 : v;
}

const readF64 = (d: Uint8Array, o: number) => new DataView(d.buffer, d.byteOffset, d.byteLength).getFloat64(o, true);
const readU16 = (d: Uint8Array, o: number) => {
  if (o + 2 > d.length) throw damaged();
  return d[o] | (d[o + 1] << 8);
};
const readU32 = (d: Uint8Array, o: number) => (readU16(d, o) | (readU16(d, o + 2) << 16)) >>> 0;

/** Registro seguido de sus CONTINUE: segmentos y posición del siguiente registro. */
function withContinues(s: Uint8Array, rec: Rec): { segs: Uint8Array[]; next: number } {
  const segs = [rec.data];
  let next = rec.next;
  for (let r = recordAt(s, next); r && r.type === R.CONTINUE; r = recordAt(s, next)) {
    segs.push(r.data);
    next = r.next;
  }
  return { segs, next };
}

function parseSst(segs: Uint8Array[]): string[] {
  const rd = new SegmentReader(segs);
  rd.u32(); // cstTotal
  const unique = rd.u32();
  if (unique > MAX_CELLS) throw damaged();
  const out: string[] = [];
  for (let i = 0; i < unique; i++) out.push(rd.unicodeString());
  return out;
}

interface SheetRef {
  name: string;
  offset: number;
}

function parseSheet(s: Uint8Array, offset: number, sst: readonly string[]): Cell[][] {
  const bof = recordAt(s, offset);
  if (!bof || bof.type !== R.BOF) throw damaged();
  const rows: Cell[][] = [];
  let cells = 0;
  const put = (r: number, c: number, v: Cell) => {
    if (r >= MAX_ROWS || c >= MAX_COLS) return;
    if (++cells > MAX_CELLS) throw new ImportError("La hoja de Excel es demasiado grande.");
    const row = (rows[r] ??= []);
    row[c] = v;
  };
  let pendingFormula: { r: number; c: number } | null = null;
  let pos = bof.next;
  for (let rec = recordAt(s, pos); rec && rec.type !== R.EOF; rec = recordAt(s, pos)) {
    const d = rec.data;
    pos = rec.next;
    switch (rec.type) {
      case R.LABELSST: {
        const i = readU32(d, 6);
        put(readU16(d, 0), readU16(d, 2), i < sst.length ? sst[i] : "");
        break;
      }
      case R.LABEL:
      case R.RSTRING: {
        if (d.length < 9) throw damaged();
        put(readU16(d, 0), readU16(d, 2), new SegmentReader([d.subarray(6)]).unicodeString());
        break;
      }
      case R.NUMBER:
        if (d.length < 14) throw damaged();
        put(readU16(d, 0), readU16(d, 2), readF64(d, 6));
        break;
      case R.RK:
        put(readU16(d, 0), readU16(d, 2), decodeRk(readU32(d, 6)));
        break;
      case R.MULRK: {
        const r = readU16(d, 0);
        const first = readU16(d, 2);
        const n = (d.length - 6) / 6;
        if (!Number.isInteger(n) || n < 1) throw damaged();
        for (let k = 0; k < n; k++) put(r, first + k, decodeRk(readU32(d, 4 + k * 6 + 2)));
        break;
      }
      case R.FORMULA: {
        if (d.length < 14) throw damaged();
        const r = readU16(d, 0);
        const c = readU16(d, 2);
        if (d[12] === 0xff && d[13] === 0xff) {
          const kind = d[6];
          if (kind === 0) pendingFormula = { r, c }; // texto: viene en el registro STRING siguiente
          else if (kind === 1) put(r, c, d[8] === 1);
          else if (kind === 3) put(r, c, "");
        } else put(r, c, readF64(d, 6));
        break;
      }
      case R.STRING: {
        const { segs, next } = withContinues(s, rec);
        pos = next;
        if (pendingFormula) put(pendingFormula.r, pendingFormula.c, new SegmentReader(segs).unicodeString());
        pendingFormula = null;
        break;
      }
      case R.BOOLERR:
        if (d.length < 8) throw damaged();
        if (d[7] === 0) put(readU16(d, 0), readU16(d, 2), d[6] === 1);
        break;
    }
  }
  // Huecos (filas o celdas sin registro) como null
  const out: Cell[][] = [];
  let slots = 0;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    slots += row.length + 1;
    if (slots > MAX_SLOTS) throw new ImportError("La hoja de Excel es demasiado grande.");
    out.push(Array.from({ length: row.length }, (_, c) => row[c] ?? null));
  }
  return out;
}

export function parseBiff8(s: Uint8Array): XlsWorkbook {
  const bof = recordAt(s, 0);
  if (!bof || bof.type !== R.BOF || bof.data.length < 4) throw damaged();
  const version = readU16(bof.data, 0);
  if (version !== 0x0600) {
    throw new ImportError("Es un Excel muy antiguo (anterior a 97). Ábrelo y guárdalo como .xls o como CSV.");
  }
  const sheets: SheetRef[] = [];
  let sst: string[] = [];
  let date1904 = false;
  let pos = bof.next;
  for (let rec = recordAt(s, pos); rec && rec.type !== R.EOF; rec = recordAt(s, pos)) {
    pos = rec.next;
    const d = rec.data;
    if (rec.type === R.FILEPASS) throw new ImportError("El archivo está protegido con contraseña: quítasela en Excel o exporta los movimientos en CSV.");
    if (rec.type === R.BOUNDSHEET) {
      if (d.length < 8) throw damaged();
      const offset = readU32(d, 0);
      const dt = d[5];
      // Nombre: ShortXLUnicodeString = [cch][opciones][caracteres]
      const rd = new SegmentReader([d.subarray(6)]);
      const cch = rd.u8();
      const name = rd.chars(cch, (rd.u8() & 1) === 1);
      if (dt === 0) sheets.push({ name, offset });
    } else if (rec.type === R.DATEMODE) {
      date1904 = readU16(d, 0) === 1;
    } else if (rec.type === R.SST) {
      const { segs, next } = withContinues(s, rec);
      pos = next;
      sst = parseSst(segs);
    }
  }
  if (!sheets.length) throw new ImportError("El archivo de Excel no tiene ninguna hoja de cálculo que leer.");
  return {
    date1904,
    sheets: sheets.map((sh) => {
      if (sh.offset >= s.length) throw damaged();
      return { name: sh.name, rows: parseSheet(s, sh.offset, sst) };
    }),
  };
}

/** .xls → libro con sus hojas de cálculo. */
export function readXls(bytes: Uint8Array): XlsWorkbook {
  return parseBiff8(readCfbStream(bytes, ["Workbook", "Book"]));
}
