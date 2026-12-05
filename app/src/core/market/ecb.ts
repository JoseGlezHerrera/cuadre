/**
 * Tipos de cambio de referencia del Banco Central Europeo (gratis, sin clave). Se publican los días
 * laborables hacia las 16:00 (hora central europea) y se usan solo cuando un valor no cotiza en euros:
 * el precio se convierte y en pantalla se ve qué cambio se aplicó y de qué día.
 *
 * Fuente: https://data.ecb.europa.eu (serie EXR, D.{moneda}.EUR.SP00.A).
 */
import { tokenize } from "../import/csv";
import { Big } from "../money";
import { isoDate, positiveDecimal } from "./schema";
import { MarketError, type FxRate, type MarketTransport } from "./types";

/** Monedas que publica el BCE frente al euro. */
export const ECB_CURRENCIES: readonly string[] = [
  "USD", "JPY", "CZK", "DKK", "GBP", "HUF", "PLN", "RON", "SEK", "CHF", "ISK", "NOK", "TRY", "AUD", "BRL",
  "CAD", "CNY", "HKD", "IDR", "ILS", "INR", "KRW", "MXN", "MYR", "NZD", "PHP", "SGD", "THB", "ZAR",
];

/** Moneda del BCE de la que depende un precio (los peniques de Londres usan la libra). */
export const fxCurrencyOf = (currency: string): string | null => {
  if (currency === "EUR") return null;
  const c = currency === "GBX" ? "GBP" : currency;
  return ECB_CURRENCIES.includes(c) ? c : null;
};

const MAX_BODY = 200_000;
const bad = () => new MarketError("bad-response", "La respuesta del BCE no tiene el formato esperado.");

/** CSV del BCE (format=csvdata): se leen las columnas por su nombre, no por su posición. */
export function parseEcbCsv(body: string, requested: readonly string[], fetchedAt: Date): Map<string, FxRate> {
  if (body.length > MAX_BODY) throw bad();
  let rows: string[][];
  try {
    rows = tokenize(body, ",").filter((r) => r.some((v) => v.trim()));
  } catch {
    throw bad();
  }
  const header = rows[0]?.map((h) => h.trim().toUpperCase()) ?? [];
  const col = (name: string) => header.indexOf(name);
  const [cur, denom, period, value] = [col("CURRENCY"), col("CURRENCY_DENOM"), col("TIME_PERIOD"), col("OBS_VALUE")];
  if ([cur, denom, period, value].some((i) => i < 0)) throw bad();
  const wanted = new Set(requested);
  const out = new Map<string, FxRate>();
  for (const r of rows.slice(1, 500)) {
    const c = (r[cur] ?? "").trim().toUpperCase();
    if (!wanted.has(c) || (r[denom] ?? "").trim().toUpperCase() !== "EUR") continue;
    const date = isoDate((r[period] ?? "").trim());
    // Un euro nunca vale menos de una millonésima ni más de un millón de unidades de nada
    const perEur = positiveDecimal((r[value] ?? "").trim(), 1_000_000);
    if (!date || !perEur || new Big(perEur).lt("0.000001")) continue;
    const prev = out.get(c);
    if (!prev || prev.date < date) out.set(c, { currency: c, perEur, date, fetchedAt: fetchedAt.toISOString() });
  }
  return out;
}

/** Serie diaria del BCE (lastNObservations): para el cambio de un día pasado sin decir qué día interesa. */
export function parseEcbSeries(body: string, requested: readonly string[]): Map<string, { date: string; perEur: string }[]> {
  if (body.length > MAX_BODY) throw bad();
  let rows: string[][];
  try {
    rows = tokenize(body, ",").filter((r) => r.some((v) => v.trim()));
  } catch {
    throw bad();
  }
  const header = rows[0]?.map((h) => h.trim().toUpperCase()) ?? [];
  const col = (name: string) => header.indexOf(name);
  const [cur, denom, period, value] = [col("CURRENCY"), col("CURRENCY_DENOM"), col("TIME_PERIOD"), col("OBS_VALUE")];
  if ([cur, denom, period, value].some((i) => i < 0)) throw bad();
  const wanted = new Set(requested);
  const out = new Map<string, Map<string, string>>();
  for (const r of rows.slice(1, 12_000)) {
    const c = (r[cur] ?? "").trim().toUpperCase();
    if (!wanted.has(c) || (r[denom] ?? "").trim().toUpperCase() !== "EUR") continue;
    const date = isoDate((r[period] ?? "").trim());
    const perEur = positiveDecimal((r[value] ?? "").trim(), 1_000_000);
    if (!date || !perEur || new Big(perEur).lt("0.000001")) continue;
    if (!out.has(c)) out.set(c, new Map());
    out.get(c)!.set(date, perEur);
  }
  return new Map([...out].map(([c, m]) => [c, [...m].map(([date, perEur]) => ({ date, perEur })).sort((a, b) => (a.date < b.date ? -1 : 1))]));
}

/** Últimas `last` observaciones (ventana que acaba hoy: no revela qué fechas te interesan). */
export async function fetchSeries(transport: MarketTransport, currencies: readonly string[], last: number): Promise<Map<string, { date: string; perEur: string }[]>> {
  const list = [...new Set(currencies)].filter((c) => ECB_CURRENCIES.includes(c)).sort();
  if (!list.length) return new Map();
  const r = await transport.request({ endpoint: "ecb.fx", currencies: list, last });
  if (r.status !== 200) {
    throw new MarketError(r.status === 429 ? "rate-limit" : r.status === 404 ? "not-found" : "server", "El BCE no ha devuelto el tipo de cambio.");
  }
  return parseEcbSeries(r.body, list);
}

export async function fetchRates(transport: MarketTransport, currencies: readonly string[], now: Date): Promise<Map<string, FxRate>> {
  const list = [...new Set(currencies)].filter((c) => ECB_CURRENCIES.includes(c)).sort();
  if (!list.length) return new Map();
  const r = await transport.request({ endpoint: "ecb.fx", currencies: list });
  if (r.status !== 200) {
    throw new MarketError(
      r.status === 429 ? "rate-limit" : r.status === 404 ? "not-found" : "server",
      "El BCE no ha devuelto el tipo de cambio. Se volverá a intentar más tarde.",
    );
  }
  return parseEcbCsv(r.body, list, now);
}

/**
 * Precio en euros. GBX (peniques) se pasa a libras; el resto se divide por el cambio del BCE.
 * null si falta el cambio: nunca se inventa.
 */
export function toEur(amount: string, currency: string, rates: ReadonlyMap<string, FxRate>): { eur: Big; rate: FxRate | null } | null {
  const v = new Big(amount);
  if (currency === "EUR") return { eur: v, rate: null };
  const fx = fxCurrencyOf(currency);
  const rate = fx ? rates.get(fx) : undefined;
  if (!fx || !rate) return null;
  const units = currency === "GBX" ? v.div(100) : v;
  return { eur: units.div(rate.perEur), rate };
}
