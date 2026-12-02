/**
 * Entrada de los importadores: bytes de un archivo que llega de cualquier sitio (selector, «Compartir»).
 * Se trata siempre como hostil: tamaño acotado, formato por su contenido (no por la extensión) y texto
 * decodificado sin suponer la codificación.
 */

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Error con un mensaje pensado para el usuario (se muestra tal cual). */
export class ImportError extends Error {}

export interface InputFile {
  name: string;
  bytes: Uint8Array;
}

export type Container = "cfb" | "zip" | "pdf" | "text" | "binary";

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);

/** Qué es el archivo por sus primeros bytes (la extensión miente a menudo: «.xls» que son HTML, CSV como .txt...). */
export function sniffContainer(b: Uint8Array): Container {
  if (startsWith(b, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "cfb"; // Excel 97-2003 (OLE2)
  if (startsWith(b, [0x50, 0x4b, 0x03, 0x04])) return "zip"; // .xlsx, .ods, .zip
  if (startsWith(b, [0x25, 0x50, 0x44, 0x46])) return "pdf";
  if (startsWith(b, [0xff, 0xfe]) || startsWith(b, [0xfe, 0xff])) return "text"; // UTF-16 con BOM
  // Texto: casi sin bytes de control (NUL, etc.) en el primer bloque
  const n = Math.min(b.length, 8192);
  let control = 0;
  for (let i = 0; i < n; i++) {
    const c = b[i];
    if (c === 0 || (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d && c !== 0x0c)) control++;
  }
  return control <= n * 0.01 ? "text" : "binary";
}

export type TextEncoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

/**
 * Decodifica texto sin suponer: BOM si lo hay; si no, UTF-8 estricto y, si no lo es, Windows-1252
 * (lo que exportan muchos bancos españoles: «Más datos», «€»). Nunca devuelve caracteres de sustitución
 * silenciosos por elegir mal la codificación.
 */
export function decodeText(b: Uint8Array): { text: string; encoding: TextEncoding } {
  if (startsWith(b, [0xef, 0xbb, 0xbf])) return { text: new TextDecoder("utf-8").decode(b.subarray(3)), encoding: "utf-8" };
  if (startsWith(b, [0xff, 0xfe])) return { text: new TextDecoder("utf-16le").decode(b.subarray(2)), encoding: "utf-16le" };
  if (startsWith(b, [0xfe, 0xff])) return { text: new TextDecoder("utf-16be").decode(b.subarray(2)), encoding: "utf-16be" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(b), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(b), encoding: "windows-1252" };
  }
}

/** Comprobaciones previas comunes a todos los orígenes. */
export function checkSize(bytes: Uint8Array): void {
  if (bytes.length === 0) throw new ImportError("El archivo está vacío.");
  if (bytes.length > MAX_FILE_BYTES) throw new ImportError("El archivo pesa más de 10 MB: no parece un export de movimientos.");
}

/** Quita caracteres de control y de dirección (bidi), y recorta la longitud. */
export function cleanText(v: unknown, max = 300): string {
  const s = v == null ? "" : String(v);
  return (
    s
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max)
  );
}

/** Normaliza un texto para comparar cabeceras: minúsculas, sin acentos ni signos. */
export function normKey(v: unknown): string {
  return cleanText(v, 120)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
