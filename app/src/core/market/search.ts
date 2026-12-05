/**
 * Buscador de mercado: lo que escribes, limpio para enviarlo (y nada más), y los resultados agrupados por
 * valor: «NVIDIA» una vez, con el listado preferido (en euros si lo hay), no veinte bolsas.
 */
import { rankListings } from "./eodhd";
import { ISIN_RE, type Listing } from "./types";

export const MIN_QUERY = 2;
export const MAX_QUERY = 40;
/** Espera tras la última tecla antes de buscar: escribir «nvidia» es una búsqueda, no seis. */
export const DEBOUNCE_MS = 450;
/** Una búsqueda repetida en esta semana sale de la caché. */
export const SEARCH_TTL_MS = 7 * 24 * 3600_000;

/**
 * Texto que se puede enviar: letras (también con acento), números, espacios y . & ' - (lo mismo que acepta
 * el plugin nativo). Lo demás se quita; espacios de sobra, también.
 */
export function normalizeQuery(s: string): string {
  return s
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} .&'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_QUERY)
    .trim();
}

/** Clave de caché: sin mayúsculas ni acentos («Nestlé» y «nestle» son la misma búsqueda). */
export const searchKey = (q: string) =>
  normalizeQuery(q)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

const TYPE_ORDER: Record<Listing["type"], number> = { stock: 0, etf: 1, index: 2, fund: 3, other: 4 };

/**
 * Un resultado por valor: los listados con el mismo ISIN se juntan y se queda el preferido para España
 * (rankListings). Sin ISIN (índices, por ejemplo), cada uno va aparte. Se respeta el orden de relevancia del
 * proveedor y, a igualdad, primero el que coincide exactamente con lo escrito.
 */
export function groupResults(listings: readonly Listing[], query: string, max = 20): Listing[] {
  const q = searchKey(query);
  const groups = new Map<string, Listing[]>();
  const order: string[] = [];
  for (const l of listings) {
    const key = l.isin && ISIN_RE.test(l.isin) ? `isin:${l.isin}` : `code:${l.code}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key)!.push(l);
  }
  const picked = order.map((key, i) => {
    const g = groups.get(key)!;
    const best = key.startsWith("isin:") ? (rankListings(g[0].isin!, g.filter((l) => l.type !== "index"))[0] ?? g[0]) : g[0];
    const exact = g.some((l) => l.code.split(".")[0].toLowerCase() === q || searchKey(l.name) === q);
    return { best, i, exact };
  });
  return picked
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.i - b.i || TYPE_ORDER[a.best.type] - TYPE_ORDER[b.best.type])
    .slice(0, max)
    .map((p) => p.best);
}

export type ChartRange = "1D" | "1S" | "1M" | "1A" | "MAX";
export const CHART_RANGES: { id: ChartRange; label: string; days: number | null }[] = [
  { id: "1D", label: "1D", days: null },
  { id: "1S", label: "1S", days: 7 },
  { id: "1M", label: "1M", days: 31 },
  { id: "1A", label: "1A", days: 366 },
  { id: "MAX", label: "Máx.", days: null },
];

/** Cierres diarios de un tramo (todos desde la primera fecha del tramo; «Máx.»: todos). */
export function sliceRange<T extends { date: string }>(bars: readonly T[], range: Exclude<ChartRange, "1D">, today: string): T[] {
  const days = CHART_RANGES.find((r) => r.id === range)!.days;
  if (days === null) return [...bars];
  const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - days);
  const iso = from.toISOString().slice(0, 10);
  return bars.filter((b) => b.date >= iso);
}

/** Como mucho `max` puntos para dibujar (el primero, el último, y el mínimo y el máximo de cada tramo). */
export function downsample<T extends { close: string }>(points: readonly T[], max = 360): T[] {
  if (points.length <= max) return [...points];
  const bucket = Math.ceil(points.length / (max / 2));
  const out: T[] = [points[0]];
  for (let i = 1; i < points.length - 1; i += bucket) {
    const slice = points.slice(i, Math.min(i + bucket, points.length - 1));
    let lo = slice[0];
    let hi = slice[0];
    for (const p of slice) {
      if (Number(p.close) < Number(lo.close)) lo = p;
      if (Number(p.close) > Number(hi.close)) hi = p;
    }
    const pair = slice.indexOf(lo) <= slice.indexOf(hi) ? [lo, hi] : [hi, lo];
    for (const p of pair) if (out[out.length - 1] !== p) out.push(p);
  }
  out.push(points[points.length - 1]);
  return out;
}
