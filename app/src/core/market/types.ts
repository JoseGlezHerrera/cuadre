/**
 * Cotizaciones en línea: tipos compartidos por el proveedor, la valoración y la interfaz.
 *
 * Lo único que sale del móvil son símbolos (NVDA.US), ISIN y, en el buscador, lo que escribas. Nunca
 * importes, posiciones, saldos ni fechas tuyas: las peticiones se describen aquí y el plugin nativo
 * (native/android/MarketDataPlugin.java) solo sabe construir estas, con sus argumentos validados.
 */

/** Ticker con su bolsa, en el formato de EODHD: «NVDA.US», «NVD.XETRA», «IE00BYX5MX67.EUFUND». */
export const CODE_RE = /^[A-Z0-9][A-Z0-9-]{0,14}\.[A-Z]{1,10}$/;
export const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
export const CURRENCY_RE = /^[A-Z]{3}$/;

export type ListingType = "stock" | "etf" | "fund" | "index" | "other";

/** Un valor cotizado en una bolsa concreta (el mismo ISIN puede tener varios). */
export interface Listing {
  code: string;
  name: string;
  exchange: string;
  currency: string; // ISO 4217; «GBX» para peniques de Londres
  type: ListingType;
  isin: string | null;
  country: string;
}

/** Último precio conocido de un listado, en su moneda. */
export interface Quote {
  code: string;
  price: string; // decimal exacto
  previousClose: string | null; // cierre anterior: para la variación del día
  currency: string;
  at: string; // ISO: a qué hora es el precio (no cuándo lo pedimos)
  fetchedAt: string; // ISO: cuándo lo pedimos
  kind: "live" | "nav"; // live: en bolsa con retraso; nav: valor liquidativo diario de un fondo
}

/** Tipo de cambio de referencia del BCE: unidades de `currency` por 1 €. */
export interface FxRate {
  currency: string;
  perEur: string;
  date: string; // YYYY-MM-DD del BCE
  fetchedAt: string;
}

/** Lo que el usuario fija a mano para un ISIN: otro listado o «sin cotización automática». */
export interface InstrumentOverride {
  isin: string;
  code: string | null; // null: no buscar precio automático para este valor
  currency: string | null;
  name: string;
  updatedAt: string;
}

/** Valor de tu lista de seguimiento (buscador de mercado). */
export interface WatchItem {
  code: string;
  name: string;
  isin: string | null;
  currency: string;
  type: ListingType;
  addedAt: string;
}

export interface MarketSettings {
  enabled: boolean; // interruptor «Cotizaciones en línea» (apagado por defecto)
  consentAt: string | null; // cuándo aceptaste la pantalla que explica qué se envía
  overrides: InstrumentOverride[];
  watchlist: WatchItem[];
}

export const emptyMarketSettings = (): MarketSettings => ({ enabled: false, consentAt: null, overrides: [], watchlist: [] });

/** Cuota del proveedor (EODHD: llamadas al día, se reinicia a medianoche GMT). */
export interface AccountInfo {
  dailyLimit: number; // límite diario + extra
  used: number; // llamadas gastadas hoy, según el proveedor
  usedDate: string; // YYYY-MM-DD (UTC) al que se refiere `used`
  plan: "free" | "paid" | "trial" | "unknown";
}

/**
 * Peticiones posibles. Es la frontera con el plugin nativo: no hay URL libre. Las fechas no son tuyas:
 * `from`/`to` salen de ventanas fijas contadas desde hoy (último mes, último año...).
 */
export type MarketRequest =
  | { endpoint: "eodhd.realtime"; codes: string[] }
  | { endpoint: "eodhd.eod"; code: string; from: string; to: string }
  | { endpoint: "eodhd.search"; query: string; limit: number }
  | { endpoint: "eodhd.user" }
  | { endpoint: "eodhd.intraday"; code: string; from: number; to: number }
  | { endpoint: "ecb.fx"; currencies: string[]; last?: number };

export interface MarketResponse {
  status: number;
  body: string;
}

export type MarketErrorKind =
  | "unavailable" // sin plugin (versión web) o cotizaciones apagadas
  | "no-key" // falta la clave del proveedor
  | "unauthorized" // 401: clave no válida
  | "quota" // 402: se acabaron las llamadas de hoy
  | "forbidden" // 403: tu plan no incluye este dato
  | "not-found" // 404: el proveedor no conoce el valor
  | "rate-limit" // 429: demasiadas peticiones seguidas
  | "timeout"
  | "offline"
  | "server" // 5xx u otro estado inesperado
  | "bad-response"; // respuesta que no pasa la validación

export class MarketError extends Error {
  readonly kind: MarketErrorKind;
  constructor(kind: MarketErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

/** Transporte: en Android, el plugin nativo; en las pruebas, uno simulado. Rechaza con MarketError. */
export interface MarketTransport {
  request(req: MarketRequest): Promise<MarketResponse>;
}

export type QuoteResult = Map<string, Quote | MarketError>;

/** Interfaz del proveedor de cotizaciones: el resto de la app no sabe de EODHD. */
export interface QuoteProvider {
  readonly id: string;
  readonly label: string;
  /** Listados de un ISIN, del más conveniente (en euros) al menos. Vacío si no lo conoce. */
  findByIsin(isin: string): Promise<Listing[]>;
  /** Precios de varios listados de una vez. Cada uno puede fallar por separado. */
  quotes(listings: readonly Pick<Listing, "code" | "type" | "currency">[], now: Date): Promise<QuoteResult>;
  account(): Promise<AccountInfo>;
  /** Cierres diarios en una ventana que acaba hoy (nunca fechas tuyas): para el precio de un día pasado. */
  history(listing: Pick<Listing, "code">, from: string, to: string, maxBars?: number): Promise<{ date: string; close: string }[]>;
  /** Buscador: lo que escribes (ya limpio con normalizeQuery). Todos los listados, sin agrupar. */
  search(query: string): Promise<Listing[]>;
  /** Precios del día cada 5 minutos (instantes en segundos; solo en planes con datos intradía). */
  intraday(listing: Pick<Listing, "code">, from: number, to: number): Promise<{ t: number; close: string }[]>;
  /** Cuántas llamadas de cuota gasta pedir estos precios (para no pasarse del límite diario). */
  cost(listings: readonly Pick<Listing, "code" | "type">[]): number;
}
