/**
 * Cuándo pedir precios, sin gastar cuota ni batería de más:
 * - Solo con la app abierta y en primer plano: al abrirla, al volver a ella y cada 15 minutos mientras la
 *   miras (con el plan gratis de 20 llamadas al día, solo al abrir o volver, y como mucho una vez por hora).
 *   Nada en segundo plano: sin alertas ni widget, no aportaría nada.
 * - Con el mercado cerrado no se vuelve a pedir lo que ya es el precio de cierre.
 * - Los fondos (valor liquidativo diario) se piden una vez al día.
 * - Si el proveedor dice que pares (cuota, 429, clave mala), se para el tiempo que toca.
 */
import { todayUtcIso } from "./dates";
import { isFundListing } from "./eodhd";
import { marketPhase } from "./hours";
import type { AccountInfo, Listing, MarketErrorKind, Quote } from "./types";

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Con menos de esto al día (el plan gratis son 20) no se refresca solo cada 15 minutos. */
export const SMALL_PLAN_LIMIT = 1000;
export const LIVE_INTERVAL_MS = 15 * MIN;
const SMALL_PLAN_MIN_AGE_MS = HOUR;
const FORCE_MIN_AGE_MS = MIN;
const NAV_MIN_AGE_MS = 6 * HOUR;
const NAV_FORCE_MIN_AGE_MS = 30 * MIN;

export const isSmallPlan = (a: AccountInfo | null) => !!a && a.dailyLimit < SMALL_PLAN_LIMIT;

/** Refresco periódico con la app abierta: null = solo al abrir o volver a la app. */
export const autoIntervalMs = (a: AccountInfo | null): number | null => (isSmallPlan(a) ? null : LIVE_INTERVAL_MS);

export interface DueInput<T extends Pick<Listing, "code" | "type"> = Pick<Listing, "code" | "type">> {
  now: Date;
  listings: readonly T[];
  quotes: ReadonlyMap<string, Quote>;
  force: boolean; // el usuario pulsó «Actualizar»
  account: AccountInfo | null;
  /** Llamadas que quedan hoy (null si no se sabe). */
  remaining: number | null;
}

function isDue<T extends Pick<Listing, "code" | "type">>(l: T, q: Quote | undefined, input: DueInput<T>): boolean {
  if (!q) return true;
  const age = input.now.getTime() - Date.parse(q.fetchedAt);
  if (isFundListing(l) || q.kind === "nav") {
    // El valor liquidativo de hoy ya está: no cambia hasta mañana
    if (q.at.slice(0, 10) >= todayUtcIso(input.now)) return false;
    return age > (input.force ? NAV_FORCE_MIN_AGE_MS : NAV_MIN_AGE_MS);
  }
  const { phase, lastClose } = marketPhase(l.code, input.now);
  if (phase === "closed" && lastClose) {
    // Ya se pidió después del cierre: ese es el precio hasta que vuelva a abrir
    return Date.parse(q.fetchedAt) < lastClose.getTime() && age > FORCE_MIN_AGE_MS;
  }
  const minAge = input.force ? FORCE_MIN_AGE_MS : isSmallPlan(input.account) ? SMALL_PLAN_MIN_AGE_MS : LIVE_INTERVAL_MS - MIN;
  return age > minAge;
}

/** Qué listados toca pedir ahora; si no llega la cuota, primero los que no tienen precio y luego los más viejos. */
export function dueListings<T extends Pick<Listing, "code" | "type">>(input: DueInput<T>): { due: T[]; overBudget: number } {
  const due = input.listings.filter((l) => isDue(l, input.quotes.get(l.code), input));
  if (input.remaining === null || due.length <= input.remaining) return { due, overBudget: 0 };
  const sorted = [...due].sort((a, b) => {
    const qa = input.quotes.get(a.code);
    const qb = input.quotes.get(b.code);
    if (!qa !== !qb) return qa ? 1 : -1;
    return (qa ? Date.parse(qa.fetchedAt) : 0) - (qb ? Date.parse(qb.fetchedAt) : 0);
  });
  const n = Math.max(0, input.remaining);
  return { due: sorted.slice(0, n), overBudget: due.length - n };
}

export interface Cooldown {
  kind: MarketErrorKind;
  until: string | null; // null: hasta que cambies algo (la clave)
  attempt: number;
}

/** Tras un error general, hasta cuándo no se vuelve a preguntar automáticamente. */
export function cooldownAfter(kind: MarketErrorKind, now: Date, previous: Cooldown | null): Cooldown | null {
  const attempt = previous && previous.kind === kind ? previous.attempt + 1 : 0;
  const after = (ms: number): Cooldown => ({ kind, until: new Date(now.getTime() + ms).toISOString(), attempt });
  switch (kind) {
    case "unauthorized":
    case "no-key":
      return { kind, until: null, attempt };
    case "quota": {
      // La cuota de EODHD se reinicia a medianoche GMT
      const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 1));
      return { kind, until: next.toISOString(), attempt };
    }
    case "rate-limit":
      return after(Math.min(30 * MIN, MIN * 2 ** attempt));
    case "server":
    case "bad-response":
      return after(Math.min(HOUR, 5 * MIN * 2 ** attempt));
    case "timeout":
    case "offline":
      return after(2 * MIN);
    default:
      return null;
  }
}

export function coolingDown(c: Cooldown | null, now: Date): boolean {
  if (!c) return false;
  if (c.until === null) return true;
  return Date.parse(c.until) > now.getTime();
}
