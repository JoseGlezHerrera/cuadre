/**
 * Validación de lo que llega de internet. Nada se usa sin pasar por aquí: campos que faltan, «NA», NaN,
 * negativos, cifras absurdas o HTML se descartan. Los textos se limpian (control, bidi) y la interfaz los
 * pinta siempre como texto, nunca como HTML.
 */
import { cleanText } from "../import/bytes";
import { Big } from "../money";

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const NUMERIC_RE = /^-?\d{1,15}(\.\d{1,15})?$/;

/**
 * Cifra exacta (string decimal sin exponente) dentro de [min, max]. Acepta number finito o texto numérico;
 * todo lo demás («NA», "", null, NaN, Infinity, true...) es null.
 */
export function decimalIn(v: unknown, min: number, max: number): string | null {
  let b: Big;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    b = new Big(v);
  } else if (typeof v === "string") {
    const s = v.trim();
    if (!NUMERIC_RE.test(s)) return null;
    b = new Big(s);
  } else {
    return null;
  }
  if (b.lt(min) || b.gt(max)) return null;
  // toFixed(): nunca «1e-7»; se recortan ceros sobrantes de la parte decimal
  return b.toFixed();
}

export const positiveDecimal = (v: unknown, max = 10_000_000): string | null => {
  const d = decimalIn(v, 0, max);
  return d !== null && new Big(d).gt(0) ? d : null;
};

export function intIn(v: unknown, min: number, max: number): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isoDate(v: unknown): string | null {
  if (typeof v !== "string" || !DATE_RE.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== v ? null : v;
}

/** Texto limpio (sin control ni bidi), recortado. Lo que no es texto es "". */
export const text = (v: unknown, max: number): string => (typeof v === "string" ? cleanText(v, max) : "");

/** Fecha y hora ISO válida (las guardadas en caché). */
export function isoDateTime(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}
