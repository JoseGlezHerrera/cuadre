/**
 * Lector mínimo de ZIP (APPNOTE de PKWARE) para abrir .xlsx: directorio central, entradas guardadas o
 * comprimidas con deflate (descomprimidas con DecompressionStream, del propio navegador) y CRC-32.
 *
 * Archivo no fiable: cada desplazamiento se comprueba, el tamaño descomprimido se cuenta mientras se
 * descomprime (no se cree el que dice el archivo: así una «bomba ZIP» se corta a tiempo) y no se aceptan
 * ZIP cifrados, multivolumen ni ZIP64, que un export de banco no necesita.
 */
import { ImportError } from "./bytes";

const MAX_ENTRIES = 5000;
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;

const damaged = () => new ImportError("El archivo de Excel está dañado o no se puede leer.");

export interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function inflateRaw(data: Uint8Array, cap: number): Promise<Uint8Array> {
  let ds: DecompressionStream;
  try {
    ds = new DecompressionStream("deflate-raw");
  } catch {
    throw new ImportError(
      "Este dispositivo no puede abrir archivos .xlsx: su navegador interno es antiguo. Actualiza «Android System WebView» desde Google Play, o exporta los movimientos en CSV.",
    );
  }
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(ds).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > cap) {
        await reader.cancel().catch(() => undefined);
        throw new ImportError("El archivo de Excel ocupa demasiado al descomprimirlo: no parece un export de movimientos.");
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw damaged();
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export class ZipReader {
  readonly entries: ZipEntry[];
  private readonly byName: Map<string, ZipEntry>;
  private readonly buf: Uint8Array;
  private readonly dv: DataView;
  private used = 0;

  constructor(buf: Uint8Array) {
    this.buf = buf;
    this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.entries = this.readDirectory();
    this.byName = new Map(this.entries.map((e) => [e.name, e]));
  }

  private u16(o: number) {
    if (o < 0 || o + 2 > this.buf.length) throw damaged();
    return this.dv.getUint16(o, true);
  }
  private u32(o: number) {
    if (o < 0 || o + 4 > this.buf.length) throw damaged();
    return this.dv.getUint32(o, true);
  }

  private readDirectory(): ZipEntry[] {
    const b = this.buf;
    // Fin del directorio central: los últimos 22 bytes más un comentario de hasta 64 KB
    let eocd = -1;
    for (let o = b.length - 22; o >= Math.max(0, b.length - 22 - 65535); o--) {
      if (b[o] === 0x50 && b[o + 1] === 0x4b && b[o + 2] === 0x05 && b[o + 3] === 0x06) {
        eocd = o;
        break;
      }
    }
    if (eocd < 0) throw damaged();
    const disk = this.u16(eocd + 4);
    const cdDisk = this.u16(eocd + 6);
    const count = this.u16(eocd + 10);
    const cdSize = this.u32(eocd + 12);
    const cdOffset = this.u32(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      throw new ImportError("El archivo de Excel es demasiado grande (ZIP64): no parece un export de movimientos.");
    }
    if (disk !== 0 || cdDisk !== 0) throw damaged();
    if (count > MAX_ENTRIES || cdOffset + cdSize > eocd) throw damaged();
    const entries: ZipEntry[] = [];
    let p = cdOffset;
    const names = new TextDecoder("utf-8");
    for (let i = 0; i < count; i++) {
      if (this.u32(p) !== 0x02014b50) throw damaged();
      const nameLen = this.u16(p + 28);
      const extraLen = this.u16(p + 30);
      const commentLen = this.u16(p + 32);
      if (p + 46 + nameLen > b.length) throw damaged();
      entries.push({
        flags: this.u16(p + 8),
        method: this.u16(p + 10),
        crc: this.u32(p + 16),
        compressedSize: this.u32(p + 20),
        size: this.u32(p + 24),
        localOffset: this.u32(p + 42),
        name: names.decode(b.subarray(p + 46, p + 46 + nameLen)),
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  /** Contenido de una entrada, o null si no existe. */
  async read(name: string): Promise<Uint8Array | null> {
    const e = this.byName.get(name);
    if (!e) return null;
    if (e.flags & 1) throw new ImportError("El archivo está protegido con contraseña: quítasela en Excel o exporta los movimientos en CSV.");
    if (this.u32(e.localOffset) !== 0x04034b50) throw damaged();
    const start = e.localOffset + 30 + this.u16(e.localOffset + 26) + this.u16(e.localOffset + 28);
    const end = start + e.compressedSize;
    if (end > this.buf.length) throw damaged();
    const raw = this.buf.subarray(start, end);
    const cap = Math.min(MAX_ENTRY_BYTES, MAX_TOTAL_BYTES - this.used);
    let out: Uint8Array;
    if (e.method === 0) {
      if (raw.length > cap) throw new ImportError("El archivo de Excel ocupa demasiado: no parece un export de movimientos.");
      out = raw;
    } else if (e.method === 8) out = await inflateRaw(raw, cap);
    else throw damaged();
    this.used += out.length;
    if (out.length !== e.size || crc32(out) !== e.crc) throw damaged();
    return out;
  }

  /** Texto UTF-8 de una entrada (los XML de Office lo son), o null si no existe. */
  async text(name: string): Promise<string | null> {
    const b = await this.read(name);
    return b === null ? null : new TextDecoder("utf-8").decode(b);
  }
}
