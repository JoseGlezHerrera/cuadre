/**
 * Escritor mínimo de .xls (BIFF8 dentro de OLE2/CFB) SOLO para los tests: construye a medida los casos
 * difíciles del lector (mini flujo, cadenas partidas entre registros CONTINUE con cambio de codificación,
 * texto enriquecido, RK/MULRK, fórmulas, 1904...) y archivos dañados a propósito.
 */

export type WCell =
  | { t: "sst"; v: string; rich?: boolean }
  | { t: "label"; v: string }
  | { t: "number"; v: number }
  | { t: "rk"; v: number; mode: "int" | "int100" | "float" }
  | { t: "formulaNum"; v: number }
  | { t: "formulaStr"; v: string }
  | { t: "formulaBool"; v: boolean }
  | { t: "bool"; v: boolean }
  | { t: "error" };

export interface WSheet {
  name: string;
  rows: (WCell | null)[][];
  mulrkRow?: { row: number; col: number; values: number[] }; // enteros
}

export interface WOptions {
  date1904?: boolean;
  maxRecord?: number; // tamaño máximo de un registro (8224 en Excel); pequeño para forzar CONTINUE
  continueWide?: boolean;
  biffVersion?: number;
  padTo?: number; // rellena el flujo hasta este tamaño (para salir del mini flujo)
  streamName?: string;
}

class Bytes {
  private parts: number[] = [];
  u8(v: number) {
    this.parts.push(v & 0xff);
    return this;
  }
  u16(v: number) {
    return this.u8(v).u8(v >>> 8);
  }
  u32(v: number) {
    return this.u16(v & 0xffff).u16(v >>> 16);
  }
  f64(v: number) {
    const dv = new DataView(new ArrayBuffer(8));
    dv.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) this.u8(dv.getUint8(i));
    return this;
  }
  raw(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i++) this.u8(b[i]);
    return this;
  }
  get length() {
    return this.parts.length;
  }
  bytes() {
    return Uint8Array.from(this.parts);
  }
}

const wide = (s: string) => [...s].some((c) => c.charCodeAt(0) > 0xff);
const chars = (s: string, isWide: boolean) => {
  const b = new Bytes();
  for (const c of s) {
    if (isWide) b.u16(c.charCodeAt(0));
    else b.u8(c.charCodeAt(0));
  }
  return b.bytes();
};

const record = (type: number, body: Uint8Array) => new Bytes().u16(type).u16(body.length).raw(body).bytes();

/** XLUnicodeString de una celda LABEL o STRING. */
const xlString = (s: string) => {
  const w = wide(s);
  return new Bytes().u16(s.length).u8(w ? 1 : 0).raw(chars(s, w)).bytes();
};

/** RK: entero de 30 bits, entero /100 o los 30 bits altos de un double. */
export function encodeRk(v: number, mode: "int" | "int100" | "float"): number {
  if (mode === "int") return ((v << 2) | 2) >>> 0;
  if (mode === "int100") return ((Math.round(v * 100) << 2) | 3) >>> 0;
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, v, true);
  return dv.getUint32(4, true) & 0xfffffffc;
}

/**
 * Tabla SST repartida en registros de como mucho `max` bytes. La cabecera de cada cadena nunca se parte; sus
 * caracteres sí: el resto va en un CONTINUE que empieza con un byte de opciones (8 o 16 bits). Cada trozo
 * usa 8 bits si puede, así se prueban los cambios de codificación a mitad de cadena; con `continueWide`,
 * los trozos siguientes van siempre en 16 bits.
 */
function sstRecords(strings: { v: string; rich: boolean }[], max: number, continueWide: boolean): Uint8Array[] {
  const recs: Bytes[] = [new Bytes().u32(strings.length).u32(strings.length)];
  let cur = recs[0];
  const room = () => max - cur.length;
  const next = () => {
    cur = new Bytes();
    recs.push(cur);
  };
  for (const { v, rich } of strings) {
    const cs = [...v].map((c) => c.charCodeAt(0));
    let w = cs.some((c) => c > 0xff);
    if (room() < 3 + (rich ? 2 : 0) + (w ? 2 : 1)) next();
    cur.u16(cs.length).u8((w ? 1 : 0) | (rich ? 8 : 0));
    if (rich) cur.u16(1);
    for (let i = 0; i < cs.length; ) {
      if (room() < (w ? 2 : 1)) {
        next();
        w = continueWide || cs.slice(i).some((c) => c > 0xff);
        cur.u8(w ? 1 : 0);
        continue;
      }
      if (w) cur.u16(cs[i]);
      else cur.u8(cs[i]);
      i++;
    }
    // Un tramo de formato (4 bytes), que también puede caer en el siguiente CONTINUE (sin byte de opciones)
    if (rich) {
      for (let k = 0; k < 4; k++) {
        if (room() < 1) next();
        cur.u8(k === 0 ? 1 : 0);
      }
    }
  }
  return recs.map((b, i) => record(i === 0 ? 0x00fc : 0x003c, b.bytes()));
}

const bof = (version: number, dt: number) =>
  record(0x0809, new Bytes().u16(version).u16(dt).u16(0x0dbb).u16(0x07cc).u32(0).u32(0x0600).bytes());
const eof = () => record(0x000a, new Uint8Array(0));

function cellRecords(r: number, c: number, cell: WCell): Uint8Array[] {
  const head = () => new Bytes().u16(r).u16(c).u16(0);
  switch (cell.t) {
    case "label":
      return [record(0x0204, head().raw(xlString(cell.v)).bytes())];
    case "number":
      return [record(0x0203, head().f64(cell.v).bytes())];
    case "rk":
      return [record(0x027e, head().u32(encodeRk(cell.v, cell.mode)).bytes())];
    case "formulaNum":
      return [record(0x0006, head().f64(cell.v).u16(0).u32(0).u16(0).bytes())];
    case "formulaStr":
      return [
        record(0x0006, head().raw([0, 0, 0, 0, 0, 0, 0xff, 0xff]).u16(0).u32(0).u16(0).bytes()),
        record(0x0207, xlString(cell.v)),
      ];
    case "formulaBool":
      return [record(0x0006, head().raw([1, 0, cell.v ? 1 : 0, 0, 0, 0, 0xff, 0xff]).u16(0).u32(0).u16(0).bytes())];
    case "bool":
      return [record(0x0205, head().u8(cell.v ? 1 : 0).u8(0).bytes())];
    case "error":
      return [record(0x0205, head().u8(0x07).u8(1).bytes())]; // #DIV/0!
    case "sst":
      throw new Error("sst se escribe aparte");
  }
}

/** Flujo Workbook (BIFF8). */
export function workbookStream(sheets: WSheet[], opts: WOptions = {}): Uint8Array {
  const version = opts.biffVersion ?? 0x0600;
  const max = opts.maxRecord ?? 8224;
  const sst: { v: string; rich: boolean }[] = [];
  const sstIndex = new Map<string, number>();
  for (const s of sheets) {
    for (const row of s.rows) {
      for (const cell of row) {
        if (cell?.t === "sst" && !sstIndex.has(cell.v)) {
          sstIndex.set(cell.v, sst.length);
          sst.push({ v: cell.v, rich: !!cell.rich });
        }
      }
    }
  }
  const sheetStreams = sheets.map((s) => {
    const parts: Uint8Array[] = [bof(version, 0x0010)];
    s.rows.forEach((row, r) =>
      row.forEach((cell, c) => {
        if (!cell) return;
        if (cell.t === "sst") parts.push(record(0x00fd, new Bytes().u16(r).u16(c).u16(0).u32(sstIndex.get(cell.v)!).bytes()));
        else parts.push(...cellRecords(r, c, cell));
      }),
    );
    if (s.mulrkRow) {
      const b = new Bytes().u16(s.mulrkRow.row).u16(s.mulrkRow.col);
      for (const v of s.mulrkRow.values) b.u16(0).u32(encodeRk(v, "int"));
      b.u16(s.mulrkRow.col + s.mulrkRow.values.length - 1);
      parts.push(record(0x00bd, b.bytes()));
    }
    parts.push(eof());
    return concat(parts);
  });
  const boundsheet = (offset: number, name: string) => {
    const w = wide(name);
    return record(0x0085, new Bytes().u32(offset).u8(0).u8(0).u8(name.length).u8(w ? 1 : 0).raw(chars(name, w)).bytes());
  };
  const globalsWith = (offsets: number[]) =>
    concat([
      bof(version, 0x0005),
      record(0x0022, new Bytes().u16(opts.date1904 ? 1 : 0).bytes()),
      record(0x00e0, new Uint8Array(20)), // un formato de celda (XF «General»): Excel siempre los incluye
      ...sheets.map((s, i) => boundsheet(offsets[i], s.name)),
      ...(sst.length ? sstRecords(sst, max, !!opts.continueWide) : []),
      eof(),
    ]);
  // Dos pasadas: el tamaño de la parte global no depende de los desplazamientos
  const globalsLen = globalsWith(sheets.map(() => 0)).length;
  const offsets: number[] = [];
  let at = globalsLen;
  for (const s of sheetStreams) {
    offsets.push(at);
    at += s.length;
  }
  let stream = concat([globalsWith(offsets), ...sheetStreams]);
  if (opts.padTo && stream.length < opts.padTo) stream = concat([stream, new Uint8Array(opts.padTo - stream.length)]);
  return stream;
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;

/** Contenedor OLE2 (versión 3, sectores de 512 bytes) con un único flujo. Menos de 4096 bytes: mini flujo. */
export function cfb(stream: Uint8Array, name = "Workbook"): Uint8Array {
  const sectors: Uint8Array[] = [];
  const fat: number[] = [];
  const alloc = (content: Uint8Array): number => {
    const start = sectors.length;
    const n = Math.max(1, Math.ceil(content.length / 512));
    for (let i = 0; i < n; i++) {
      const s = new Uint8Array(512);
      s.set(content.subarray(i * 512, (i + 1) * 512));
      sectors.push(s);
      fat[start + i] = i === n - 1 ? ENDOFCHAIN : start + i + 1;
    }
    return start;
  };
  const mini = stream.length < 4096;
  let rootStart = ENDOFCHAIN;
  let rootSize = 0;
  let streamStart: number;
  let miniFatStart = ENDOFCHAIN;
  if (mini) {
    const n = Math.ceil(stream.length / 64);
    const container = new Uint8Array(n * 64);
    container.set(stream);
    rootStart = alloc(container);
    rootSize = container.length;
    const mf = new Bytes();
    for (let i = 0; i < 128; i++) mf.u32(i < n ? (i === n - 1 ? ENDOFCHAIN : i + 1) : FREESECT);
    miniFatStart = alloc(mf.bytes());
    streamStart = 0;
  } else streamStart = alloc(stream);

  const entry = (entryName: string, type: number, start: number, size: number, child: number) => {
    const b = new Bytes();
    const nameBytes = new Bytes();
    for (const ch of entryName) nameBytes.u16(ch.charCodeAt(0));
    const padded = new Uint8Array(64);
    padded.set(nameBytes.bytes());
    b.raw(padded).u16((entryName.length + 1) * 2).u8(type).u8(1).u32(FREESECT).u32(FREESECT).u32(child);
    b.raw(new Uint8Array(16)).u32(0).raw(new Uint8Array(16)).u32(start).u32(size).u32(0);
    return b.bytes();
  };
  const dir = concat([
    entry("Root Entry", 5, rootStart, rootSize, 1),
    entry(name, 2, streamStart, stream.length, FREESECT),
    new Uint8Array(256),
  ]);
  const dirStart = alloc(dir);

  let nFat = 1;
  while (sectors.length + nFat > nFat * 128) nFat++;
  const fatStart = sectors.length;
  for (let k = 0; k < nFat; k++) fat[fatStart + k] = FATSECT;
  const fatBytes = new Bytes();
  for (let i = 0; i < nFat * 128; i++) fatBytes.u32(fat[i] ?? FREESECT);
  const fb = fatBytes.bytes();
  for (let k = 0; k < nFat; k++) sectors.push(fb.subarray(k * 512, (k + 1) * 512));

  const h = new Bytes()
    .raw([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    .raw(new Uint8Array(16))
    .u16(0x003e)
    .u16(3)
    .u16(0xfffe)
    .u16(9)
    .u16(6)
    .raw(new Uint8Array(6))
    .u32(0)
    .u32(nFat)
    .u32(dirStart)
    .u32(0)
    .u32(4096)
    .u32(miniFatStart)
    .u32(mini ? 1 : 0)
    .u32(ENDOFCHAIN)
    .u32(0);
  for (let i = 0; i < 109; i++) h.u32(i < nFat ? fatStart + i : FREESECT);
  return concat([h.bytes(), ...sectors]);
}

export const xls = (sheets: WSheet[], opts: WOptions = {}) => cfb(workbookStream(sheets, opts), opts.streamName);
