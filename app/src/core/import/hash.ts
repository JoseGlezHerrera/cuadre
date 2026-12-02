/**
 * Identificadores estables para bancos que no dan uno por movimiento: el mismo movimiento en dos exports
 * que se solapan da el mismo id, así reimportar no duplica nada. No es criptográfico (no hace falta):
 * cyrb53 con dos semillas, 106 bits, colisiones despreciables para el historial de una persona.
 */
function cyrb53(str: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

export function stableHash(parts: readonly (string | number | null | undefined)[]): string {
  // Separador que no aparece en datos ya limpiados (sin caracteres de control)
  const s = parts.map((p) => (p == null ? "" : String(p))).join("\u0001");
  return cyrb53(s, 1) + cyrb53(s, 2);
}

/**
 * Ids para las filas de un archivo: hash del contenido y, si dos filas son idénticas (dos cafés iguales
 * el mismo día), un contador de aparición para no fundirlas en una.
 */
export function idFactory(prefix: string) {
  const seen = new Map<string, number>();
  return (parts: readonly (string | number | null | undefined)[]): string => {
    const h = stableHash(parts);
    const n = (seen.get(h) ?? 0) + 1;
    seen.set(h, n);
    return n === 1 ? `${prefix}:${h}` : `${prefix}:${h}.${n}`;
  };
}
