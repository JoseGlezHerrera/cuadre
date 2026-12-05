/**
 * Ajustes de cotizaciones que forman parte de tus datos (y de la copia de seguridad): el interruptor, cuándo
 * aceptaste la pantalla que explica qué se envía y los valores que corregiste a mano.
 */
import { isDemoSymbol } from "../demo";
import type { AppData } from "../types";
import type { MarketCache } from "./cache";
import { isObj, isoDateTime, text } from "./schema";
import { CODE_RE, CURRENCY_RE, ISIN_RE, emptyMarketSettings, type InstrumentOverride, type Listing, type MarketSettings } from "./types";

const MAX_OVERRIDES = 500;

export function readMarketSettings(raw: unknown): MarketSettings {
  if (!isObj(raw)) return emptyMarketSettings();
  const seen = new Set<string>();
  const overrides: InstrumentOverride[] = [];
  for (const o of Array.isArray(raw.overrides) ? raw.overrides.slice(0, MAX_OVERRIDES) : []) {
    if (!isObj(o) || typeof o.isin !== "string" || !ISIN_RE.test(o.isin) || seen.has(o.isin)) continue;
    const code = o.code === null ? null : typeof o.code === "string" && CODE_RE.test(o.code) ? o.code : undefined;
    const currency = o.currency === null ? null : typeof o.currency === "string" && CURRENCY_RE.test(o.currency) ? o.currency : undefined;
    const updatedAt = isoDateTime(o.updatedAt);
    if (code === undefined || currency === undefined || !updatedAt || (code !== null && currency === null)) continue;
    seen.add(o.isin);
    overrides.push({ isin: o.isin, code, currency, name: text(o.name, 120), updatedAt });
  }
  const consentAt = isoDateTime(raw.consentAt);
  return {
    // Sin la pantalla de consentimiento aceptada no se enciende nunca, venga de donde venga la copia
    enabled: raw.enabled === true && consentAt !== null,
    consentAt,
    overrides,
  };
}

const withMarket = (data: AppData, market: MarketSettings): AppData => ({ ...data, settings: { ...data.settings, market } });

/** Encender exige haber visto qué se envía (consentAt); apagar no borra nada. */
export function setMarketEnabled(data: AppData, enabled: boolean, now: Date): AppData {
  const m = data.settings.market;
  return withMarket(data, { ...m, enabled, consentAt: enabled ? (m.consentAt ?? now.toISOString()) : m.consentAt });
}

/** Elige a mano el listado de un valor (o ninguno: «sin cotización automática»). */
export function setOverride(data: AppData, isin: string, listing: Pick<Listing, "code" | "currency" | "name"> | null, now: Date): AppData {
  if (!ISIN_RE.test(isin) || isDemoSymbol(isin)) throw new Error("Valor no válido");
  if (!data.transactions.some((t) => t.symbol === isin)) throw new Error("Activo desconocido");
  if (listing && (!CODE_RE.test(listing.code) || !CURRENCY_RE.test(listing.currency))) throw new Error("Símbolo no válido");
  const o: InstrumentOverride = {
    isin,
    code: listing?.code ?? null,
    currency: listing?.currency ?? null,
    name: text(listing?.name ?? "", 120),
    updatedAt: now.toISOString(),
  };
  const overrides = [...data.settings.market.overrides.filter((x) => x.isin !== isin), o].slice(-MAX_OVERRIDES);
  return withMarket(data, { ...data.settings.market, overrides });
}

export function clearOverride(data: AppData, isin: string): AppData {
  return withMarket(data, { ...data.settings.market, overrides: data.settings.market.overrides.filter((x) => x.isin !== isin) });
}

/** Listado que se usa para un ISIN: el que elegiste o el primero encontrado. null = sin cotización automática. */
export function listingFor(isin: string, settings: MarketSettings, cache: Pick<MarketCache, "resolved">): Pick<Listing, "code" | "type" | "currency" | "name"> | null {
  const o = settings.overrides.find((x) => x.isin === isin);
  const found = cache.resolved.find((r) => r.isin === isin)?.listings ?? [];
  if (o) {
    if (!o.code || !o.currency) return null;
    const known = found.find((l) => l.code === o.code);
    return known ?? { code: o.code, currency: o.currency, name: o.name, type: o.code.endsWith(".EUFUND") ? "fund" : "stock" };
  }
  return found[0] ?? null;
}

/** ISIN que se pueden consultar: los reales (los de la demo empiezan por XX y nunca salen del móvil). */
export const isQueryableIsin = (s: string) => ISIN_RE.test(s) && !isDemoSymbol(s);
