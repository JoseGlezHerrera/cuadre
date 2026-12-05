/**
 * Cotizaciones en línea: estado, refresco y precios efectivos de la cartera.
 *
 * - Apagadas (por defecto) o en el navegador: cero peticiones de red.
 * - Encendidas: precios al abrir la app, al volver a ella y cada 15 min mientras la miras (con el plan
 *   gratis, solo al abrir o volver y como mucho una vez por hora). Nunca en segundo plano.
 * - Solo salen ISIN, símbolos y monedas (y la clave, que pone el plugin nativo). Ver core/market/types.ts.
 */
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { computed, ref, shallowRef } from "vue";
import { MAX_HISTORY, MAX_SEARCHES, emptyCache, readCache, serializeCache, type FxSeries, type HistoryEntry, type MarketCache, type ResolvedIsin } from "./core/market/cache";
import { MIN_QUERY, SEARCH_TTL_MS, groupResults, normalizeQuery, searchKey } from "./core/market/search";
import { addDaysIso, daysBetweenIso, localParts, todayUtcIso } from "./core/market/dates";
import { fetchRates, fetchSeries, fxCurrencyOf, toEur } from "./core/market/ecb";
import { timezoneOf } from "./core/market/hours";
import { createEodhd, parseUser } from "./core/market/eodhd";
import { autoIntervalMs, cooldownAfter, coolingDown, dueListings } from "./core/market/refresh";
import { isQueryableIsin, listingFor } from "./core/market/settings";
import { MarketError, type AccountInfo, type FxRate, type Listing, type MarketErrorKind, type Quote } from "./core/market/types";
import { asPriceEntries, dayChanges, effectivePrices, type LivePrice } from "./core/market/valuation";
import type { Big } from "./core/money";
import { isActive } from "./core/plans/plans";
import { buildLedger } from "./core/portfolio";
import type { AppData } from "./core/types";
import { createMarketBinding, type KeyResult, type MarketBinding } from "./native/market";
import { store } from "./store";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Un ISIN que el proveedor no encontró se vuelve a buscar a la semana (por si empezó a cotizar). */
const RETRY_NOT_FOUND_MS = 7 * DAY;
const ACCOUNT_MAX_AGE_MS = HOUR;
const FX_MAX_AGE_MS = 12 * HOUR;
/** Errores pasajeros: «Actualizar» puede saltarse la pausa. Cuota, clave o 429, no. */
const TRANSIENT: ReadonlySet<MarketErrorKind> = new Set(["timeout", "offline", "server", "bad-response"]);
const GLOBAL: ReadonlySet<MarketErrorKind> = new Set(["unauthorized", "quota", "rate-limit", "no-key", "offline", "timeout", "unavailable"]);

export interface MarketFiles {
  load(): Promise<string | null>;
  save(json: string): Promise<void>;
  remove(): Promise<void>;
}

/** Precio en euros de un valor en un día concreto (para las compras estimadas de los planes). */
export interface DayPrice {
  priceEur: string;
  /** Día del precio usado (el de la compra o, si su bolsa no abrió, el anterior más cercano). */
  date: string;
  source: "live" | "close";
  code: string;
  currency: string;
  nativePrice: string;
}
export const dayPriceKey = (isin: string, date: string) => `${isin}|${date}`;

export interface RefreshResult {
  status: "off" | "no-key" | "cooling" | "ok" | "error";
  error: MarketError | null;
  updated: number;
  overBudget: number;
}

const asError = (e: unknown) => (e instanceof MarketError ? e : new MarketError("server", "No se pudo pedir la cotización."));

export function createMarket(deps: { binding: MarketBinding | null; files: MarketFiles; getData: () => AppData; clock?: () => Date }) {
  const clock = deps.clock ?? (() => new Date());
  const binding = deps.binding;
  const provider = binding ? createEodhd(binding.transport) : null;
  const cache = shallowRef<MarketCache>(emptyCache());
  const keyState = ref<"unknown" | "none" | "set">("unknown");
  const refreshing = ref(false);
  const now = ref(clock());
  let accountAt = 0;
  let inflight: Promise<RefreshResult> | null = null;
  // Todo lo que toca la red y la caché, de uno en uno (refresco de la cartera y precios de los planes)
  let chain: Promise<unknown> = Promise.resolve();
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const p = chain.then(fn, fn);
    chain = p.catch(() => undefined);
    return p;
  }

  const supported = !!binding;
  const enabled = () => supported && deps.getData().settings.market.enabled;

  async function persist(next: MarketCache) {
    cache.value = next;
    try {
      await deps.files.save(serializeCache(next));
    } catch {
      /* Es una caché: si no se guarda, se vuelve a pedir */
    }
  }

  async function init() {
    try {
      const raw = await deps.files.load();
      if (raw) cache.value = readCache(raw);
    } catch {
      cache.value = emptyCache();
    }
    keyState.value = binding && (await binding.hasKey()) ? "set" : "none";
  }

  /** ISIN reales de tus posiciones abiertas (los de la demo nunca se consultan). */
  function heldIsins(d: AppData): string[] {
    return buildLedger(d.transactions.filter((t) => t.symbol))
      .positions.map((p) => p.symbol)
      .filter(isQueryableIsin);
  }
  /** ISIN de tus planes activos: se busca dónde cotizan aunque aún no los tengas (no se pide su precio). */
  const planIsins = (d: AppData) => d.plans.filter(isActive).map((p) => p.isin).filter(isQueryableIsin);

  async function run(force: boolean): Promise<RefreshResult> {
    const result = (status: RefreshResult["status"], error: MarketError | null = null, updated = 0, overBudget = 0): RefreshResult => ({
      status,
      error,
      updated,
      overBudget,
    });
    if (!enabled() || !provider || !binding) return result("off");
    if (keyState.value !== "set") return result("no-key", new MarketError("no-key", "Falta la clave de EODHD."));
    const data = deps.getData();
    const t = clock();
    const today = todayUtcIso(t);
    let c = cache.value;
    if (c.usage.day !== today) c = { ...c, usage: { day: today, calls: 0 } };
    if (coolingDown(c.cooldown, t) && !(force && c.cooldown && TRANSIENT.has(c.cooldown.kind))) {
      return result("cooling", c.lastError ? new MarketError(c.lastError.kind, c.lastError.message) : null);
    }
    refreshing.value = true;
    let calls = 0;
    let stop: MarketError | null = null;
    /** Aviso que no para el refresco (p. ej., el plan no permite buscar un valor). */
    let warning: MarketError | null = null;
    let updated = 0;

    // 1. Cuota del proveedor (no gasta llamadas)
    let account = c.account;
    if (!account || t.getTime() - accountAt > ACCOUNT_MAX_AGE_MS) {
      try {
        account = await provider.account();
        accountAt = t.getTime();
      } catch (e) {
        const err = asError(e);
        if (GLOBAL.has(err.kind)) stop = err;
      }
    }
    const usedToday = Math.max(account && account.usedDate === today ? account.used : 0, c.usage.calls);
    const remaining = () => (account ? Math.max(0, account.dailyLimit - usedToday - calls) : null);

    // 2. Encontrar el listado de los ISIN nuevos (1 llamada cada uno), también los de tus planes
    const isins = heldIsins(data);
    const overridden = new Set(data.settings.market.overrides.map((o) => o.isin));
    let resolved = c.resolved;
    for (const isin of new Set([...isins, ...planIsins(data)])) {
      if (stop || overridden.has(isin)) continue;
      const r = resolved.find((x) => x.isin === isin);
      if (r && (r.listings.length || t.getTime() - Date.parse(r.resolvedAt) < RETRY_NOT_FOUND_MS)) continue;
      if (remaining() === 0) break;
      try {
        const listings = await provider.findByIsin(isin);
        calls++;
        resolved = upsert(resolved, { isin, listings, resolvedAt: t.toISOString() });
      } catch (e) {
        const err = asError(e);
        if (GLOBAL.has(err.kind)) stop = err;
        else if (err.kind === "forbidden") {
          // El plan no deja buscarlo: no se reintenta en cada refresco (sí a la semana) y se avisa
          resolved = upsert(resolved, { isin, listings: [], resolvedAt: t.toISOString() });
          warning = new MarketError("forbidden", "Tu plan de EODHD no permite buscar alguno de tus valores: elige su símbolo a mano en Cartera.");
        }
      }
    }
    c = { ...c, resolved };

    // 3. Precios de lo que toca
    const listings = uniqueByCode(isins.map((i) => listingFor(i, data.settings.market, c)).filter((l): l is NonNullable<typeof l> => !!l));
    const quotes = new Map(c.quotes.map((q) => [q.code, q]));
    const { due, overBudget } = dueListings({ now: t, listings, quotes, force, account, remaining: remaining() });
    if (due.length && !stop) {
      const res = await provider.quotes(due, t);
      for (const [code, v] of res) {
        if (v instanceof MarketError) {
          if (GLOBAL.has(v.kind)) {
            stop ??= v;
            continue;
          }
          calls++;
          // El listado elegido automáticamente no tiene precio (o no entra en tu plan): se prueba el siguiente
          if (v.kind === "not-found" || v.kind === "forbidden") c = { ...c, resolved: dropListing(c.resolved, code, overridden) };
        } else {
          calls++;
          quotes.set(code, v);
          updated++;
        }
      }
    }

    // 4. Tipos de cambio del BCE para lo que no cotiza en euros (no gasta cuota de EODHD)
    const rates = new Map(c.rates.map((r) => [r.currency, r]));
    const need = [...new Set(listings.map((l) => fxCurrencyOf(l.currency)).filter((x): x is string => !!x))];
    const yesterday = addDaysIso(today, -1);
    const staleFx = need.some((cur) => {
      const r = rates.get(cur);
      return !r || t.getTime() - Date.parse(r.fetchedAt) > FX_MAX_AGE_MS || (r.date < yesterday && t.getTime() - Date.parse(r.fetchedAt) > HOUR);
    });
    if (staleFx && stop?.kind !== "offline") {
      try {
        for (const [k, v] of await fetchRates(binding.transport, need, t)) rates.set(k, v);
      } catch (e) {
        const err = asError(e);
        if (!stop && need.some((cur) => !rates.has(cur))) stop = err;
      }
    }

    const shown = stop ?? warning;
    const next: MarketCache = {
      ...c,
      quotes: [...quotes.values()].slice(-1000),
      rates: [...rates.values()],
      account,
      usage: { day: today, calls: c.usage.calls + calls },
      cooldown: stop ? cooldownAfter(stop.kind, t, c.cooldown) : null,
      lastError: shown ? { kind: shown.kind, message: shown.message, at: t.toISOString() } : null,
      lastRefresh: t.toISOString(),
    };
    await persist(next);
    now.value = t;
    return result(stop ? "error" : "ok", stop, updated, overBudget);
  }

  function refresh(opts: { force?: boolean } = {}): Promise<RefreshResult> {
    if (inflight) return inflight;
    inflight = serial(() => run(!!opts.force)).finally(() => {
      inflight = null;
      refreshing.value = false;
    });
    return inflight;
  }

  // ---------- Precio de un día (compras estimadas de los planes) ----------

  /**
   * Precio en euros de cada valor en cada día pedido. Para no revelar esas fechas, los cierres se piden en una
   * ventana que acaba hoy (40 días o, si hace falta, un año) y el cambio del BCE como «últimas N
   * observaciones». Sin cotizaciones encendidas, sin clave o en pausa tras un error: lo que haya en caché.
   */
  function pricesOn(reqs: readonly { isin: string; date: string }[]): Promise<Map<string, DayPrice>> {
    return serial(() => pricesOnNow(reqs));
  }

  async function pricesOnNow(reqs: readonly { isin: string; date: string }[]): Promise<Map<string, DayPrice>> {
    const out = new Map<string, DayPrice>();
    if (!enabled() || !provider || !binding || keyState.value !== "set" || !reqs.length) return out;
    const t = clock();
    const today = todayUtcIso(t);
    const data = deps.getData();
    let c = cache.value;
    if (c.usage.day !== today) c = { ...c, usage: { day: today, calls: 0 } };
    const cooling = coolingDown(c.cooldown, t);
    const account = c.account;
    let calls = 0;
    // Error general (cuota, clave, sin conexión): se deja de pedir. En un objeto porque lo cambia `fail`.
    const st: { stop: MarketError | null } = { stop: null };
    const usedToday = Math.max(account && account.usedDate === today ? account.used : 0, c.usage.calls);
    const canCall = () => !cooling && !st.stop && (!account || account.dailyLimit - usedToday - calls > 0);
    const fail = (e: unknown) => {
      const err = asError(e);
      if (GLOBAL.has(err.kind)) st.stop = err;
    };

    // 1. Dónde cotiza cada valor (un plan puede ser de algo que aún no tienes)
    let resolved = c.resolved;
    const overridden = new Set(data.settings.market.overrides.map((o) => o.isin));
    for (const isin of new Set(reqs.map((r) => r.isin))) {
      if (!isQueryableIsin(isin) || overridden.has(isin) || resolved.some((r) => r.isin === isin)) continue;
      if (!canCall()) break;
      try {
        const listings = await provider.findByIsin(isin);
        calls++;
        resolved = upsert(resolved, { isin, listings, resolvedAt: t.toISOString() });
      } catch (e) {
        fail(e);
      }
    }
    c = { ...c, resolved };

    // 2. Qué se puede sacar del precio en bolsa de hoy y qué necesita cierres de días pasados
    const quotes = new Map(c.quotes.map((q) => [q.code, q]));
    const sessionOf = (code: string, at: string) => {
      const tz = timezoneOf(code);
      return tz ? localParts(new Date(at), tz).iso : at.slice(0, 10);
    };
    type Want = { isin: string; date: string; code: string; currency: string; type: Listing["type"] };
    const wants: Want[] = [];
    for (const r of reqs) {
      if (!isQueryableIsin(r.isin)) continue;
      const l = listingFor(r.isin, data.settings.market, c);
      if (l) wants.push({ ...r, code: l.code, currency: l.currency, type: l.type });
    }
    const native = new Map<string, { price: string; date: string; source: DayPrice["source"] }>();
    const needHistory = new Map<string, Want[]>();
    for (const w of wants) {
      const q = quotes.get(w.code);
      if (q && q.kind === "live" && sessionOf(q.code, q.at) === w.date) native.set(dayPriceKey(w.isin, w.date), { price: q.price, date: w.date, source: "live" });
      else needHistory.set(w.code, [...(needHistory.get(w.code) ?? []), w]);
    }

    // 3. Cierres: ventana que acaba hoy (40 días, o un año si hace falta), uno por valor y día como mucho
    const history = new Map(c.history.map((h) => [h.code, h]));
    for (const [code, ws] of needHistory) {
      const oldest = ws.map((w) => w.date).sort()[0];
      const span = daysBetweenIso(oldest, today) <= 35 ? 40 : 370;
      const from = addDaysIso(today, -span);
      const h = history.get(code);
      const covers = !!h && todayUtcIso(new Date(h.fetchedAt)) === today && h.from <= addDaysIso(oldest, -4);
      if (!covers && canCall()) {
        try {
          const bars = await provider.history({ code }, from, today);
          calls++;
          history.set(code, { code, fetchedAt: t.toISOString(), from, bars: bars.slice(-400) });
        } catch (e) {
          fail(e);
        }
      }
      const bars = history.get(code)?.bars ?? [];
      for (const w of ws) {
        // El cierre de ese día o, si su bolsa no abrió, el anterior más cercano (hasta 4 días antes)
        const bar = [...bars].reverse().find((b) => b.date <= w.date && daysBetweenIso(b.date, w.date) <= 4);
        if (bar) native.set(dayPriceKey(w.isin, w.date), { price: bar.close, date: bar.date, source: "close" });
      }
    }

    // 4. Cambio del BCE del día (o del último publicado antes): para lo que no cotiza en euros
    const series = new Map(c.fxHistory.map((s) => [s.currency, s]));
    const fxWants = wants.filter((w) => native.has(dayPriceKey(w.isin, w.date)) && fxCurrencyOf(w.currency));
    const fxNeeded = [...new Set(fxWants.map((w) => fxCurrencyOf(w.currency)!))];
    const stale = fxNeeded.filter((cur) => {
      const s = series.get(cur);
      return !s || todayUtcIso(new Date(s.fetchedAt)) !== today;
    });
    if (stale.length && st.stop?.kind !== "offline") {
      const oldest = fxWants.map((w) => w.date).sort()[0];
      try {
        const got = await fetchSeries(binding.transport, stale, daysBetweenIso(oldest, today) <= 35 ? 30 : 300);
        for (const [cur, points] of got) series.set(cur, { currency: cur, fetchedAt: t.toISOString(), points: points.slice(-300) });
      } catch {
        /* sin cambio no hay precio en euros: esas compras esperan */
      }
    }

    for (const w of wants) {
      const k = dayPriceKey(w.isin, w.date);
      const n = native.get(k);
      if (!n) continue;
      const fx = fxCurrencyOf(w.currency);
      let rates = new Map<string, FxRate>();
      if (fx) {
        const p = [...(series.get(fx)?.points ?? [])].reverse().find((x) => x.date <= w.date && daysBetweenIso(x.date, w.date) <= 7);
        if (!p) continue;
        rates = new Map([[fx, { currency: fx, perEur: p.perEur, date: p.date, fetchedAt: t.toISOString() }]]);
      } else if (w.currency !== "EUR") continue;
      const conv = toEur(n.price, w.currency, rates);
      if (!conv || !conv.eur.gt(0)) continue;
      out.set(k, { priceEur: conv.eur.round(10).toFixed(), date: n.date, source: n.source, code: w.code, currency: w.currency, nativePrice: n.price });
    }

    const stop = st.stop;
    if (calls || stop || history.size !== c.history.length || series.size !== c.fxHistory.length || resolved !== cache.value.resolved) {
      const keep = <T extends { fetchedAt: string }>(list: T[], max: number) => list.sort((a, b) => (a.fetchedAt < b.fetchedAt ? -1 : 1)).slice(-max);
      await persist({
        ...c,
        history: keep([...history.values()] as HistoryEntry[], MAX_HISTORY),
        fxHistory: keep([...series.values()] as FxSeries[], 30),
        usage: { day: today, calls: c.usage.calls + calls },
        cooldown: stop ? cooldownAfter(stop.kind, t, c.cooldown) : c.cooldown,
        lastError: stop ? { kind: stop.kind, message: stop.message, at: t.toISOString() } : c.lastError,
      });
    }
    return out;
  }

  // ---------- Buscador de mercado ----------

  /** Por qué no se puede pedir ahora (null = se puede). Mensajes para la interfaz. */
  function blocked(cost: number): MarketError | null {
    if (!supported || !provider) return new MarketError("unavailable", "El buscador solo está en la app de Android.");
    if (!enabled()) return new MarketError("unavailable", "Activa las cotizaciones en línea para buscar en el mercado.");
    if (keyState.value !== "set") return new MarketError("no-key", "Falta tu clave de EODHD.");
    const t = clock();
    const c = cache.value;
    if (coolingDown(c.cooldown, t)) return new MarketError(c.cooldown!.kind, c.lastError?.message ?? "Espera un poco antes de volver a intentarlo.");
    const left = callsLeft();
    if (left !== null && left < cost) return new MarketError("quota", "Se han acabado las peticiones de hoy de tu plan de EODHD. Se reanudan a medianoche (hora GMT).");
    return null;
  }

  /** Llamadas que quedan hoy según tu plan (null si aún no se sabe). */
  function callsLeft(): number | null {
    const c = cache.value;
    const a = c.account;
    if (!a) return null;
    const today = todayUtcIso(clock());
    const used = Math.max(a.usedDate === today ? a.used : 0, c.usage.day === today ? c.usage.calls : 0);
    return Math.max(0, a.dailyLimit - used);
  }

  /** Apunta en la caché lo gastado (y la pausa si fue un error general), sin tocar lo demás. */
  async function spend(calls: number, err: MarketError | null, patch: Partial<MarketCache> = {}) {
    const t = clock();
    const today = todayUtcIso(t);
    const c = cache.value;
    const used = c.usage.day === today ? c.usage.calls : 0;
    await persist({
      ...c,
      ...patch,
      usage: { day: today, calls: used + calls },
      cooldown: err && GLOBAL.has(err.kind) ? cooldownAfter(err.kind, t, c.cooldown) : c.cooldown,
      lastError: err && GLOBAL.has(err.kind) ? { kind: err.kind, message: err.message, at: t.toISOString() } : c.lastError,
    });
  }

  /** Lo que escribes en el buscador (limpio) → resultados, uno por valor. Repetir una búsqueda no gasta. */
  function search(query: string): Promise<Listing[]> {
    return serial(async () => {
      const q = normalizeQuery(query);
      if (q.length < MIN_QUERY) return [];
      const key = searchKey(q);
      const t = clock();
      const hit = cache.value.searches.find((x) => x.query === key && t.getTime() - Date.parse(x.at) < SEARCH_TTL_MS);
      if (hit) return hit.results;
      const no = blocked(1);
      if (no) throw no;
      try {
        const results = groupResults(await provider!.search(q), q);
        // Las caducadas se quitan al guardar: en el móvil quedan como mucho las de la última semana
        const fresh = cache.value.searches.filter((x) => x.query !== key && t.getTime() - Date.parse(x.at) < SEARCH_TTL_MS);
        const searches = [...fresh, { query: key, at: t.toISOString(), results }].slice(-MAX_SEARCHES);
        await spend(1, null, { searches });
        return results;
      } catch (e) {
        const err = asError(e);
        await spend(1, err);
        throw err;
      }
    });
  }

  // Gráficas: en memoria, una petición por valor y día (y la intradía, cada 10 minutos como mucho)
  const charts = new Map<string, { day: string; bars: { date: string; close: string }[] }>();
  const intradays = new Map<string, { at: number; points: { t: number; close: string }[] }>();
  /** El plan gratuito de EODHD solo da un año de cierres y no incluye intradía. */
  const freePlan = () => cache.value.account?.plan === "free";

  /**
   * Cierres diarios de los últimos 30 años (con el plan gratuito, del último, que es lo que da): 1S, 1M, 1A y
   * Máx. salen de aquí.
   */
  function chart(code: string): Promise<{ date: string; close: string }[]> {
    return serial(async () => {
      const today = todayUtcIso(clock());
      const hit = charts.get(code);
      if (hit && hit.day === today) return hit.bars;
      const no = blocked(1);
      if (no) throw no;
      try {
        const bars = await provider!.history({ code }, addDaysIso(today, freePlan() ? -365 : -365 * 30), today, 12_000);
        charts.set(code, { day: today, bars });
        if (charts.size > 20) charts.delete(charts.keys().next().value!);
        await spend(1, null);
        return bars;
      } catch (e) {
        const err = asError(e);
        await spend(1, err);
        throw err;
      }
    });
  }

  /** Precios de las últimas 36 horas cada 5 minutos (5 llamadas; solo con planes que incluyen intradía). */
  function intraday(code: string): Promise<{ t: number; close: string }[]> {
    return serial(async () => {
      const t = clock().getTime();
      const hit = intradays.get(code);
      if (hit && t - hit.at < 10 * 60_000) return hit.points;
      // Con el plan gratuito ni se pide: fallaría y gastaría 5 llamadas de las 20 del día
      if (freePlan()) throw new MarketError("forbidden", "Tu plan de EODHD no incluye datos intradía.");
      const no = blocked(5);
      if (no) throw no;
      const to = Math.floor(t / 1000);
      try {
        const points = await provider!.intraday({ code }, to - 36 * 3600, to);
        intradays.set(code, { at: t, points });
        await spend(5, null);
        return points;
      } catch (e) {
        const err = asError(e);
        await spend(5, err);
        throw err;
      }
    });
  }

  /**
   * Precios de valores del buscador (tu lista de seguimiento o la ficha que abres): solo los que tocan según la
   * misma pauta que la cartera, en lotes, y se guardan con los demás. Devuelve cuántos se actualizaron.
   */
  function refreshQuotes(listings: readonly Pick<Listing, "code" | "type" | "currency">[], opts: { force?: boolean } = {}): Promise<number> {
    return serial(async () => {
      if (!listings.length || blocked(1)) return 0;
      const t = clock();
      const c = cache.value;
      const { due } = dueListings({
        listings: listings.map((l) => ({ code: l.code, type: l.type, currency: l.currency })),
        quotes: new Map(c.quotes.map((q) => [q.code, q])),
        account: c.account,
        now: t,
        force: !!opts.force,
        remaining: callsLeft(),
      });
      if (!due.length) return 0;
      const got = await provider!.quotes(due, t);
      const quotes = new Map(c.quotes.map((q) => [q.code, q]));
      let updated = 0;
      let stop: MarketError | null = null;
      for (const [code, v] of got) {
        if (v instanceof MarketError) {
          if (GLOBAL.has(v.kind)) stop = v;
        } else {
          quotes.set(code, v);
          updated++;
        }
      }
      await spend(provider!.cost(due), stop, { quotes: [...quotes.values()].slice(-1000) });
      if (stop) throw stop;
      return updated;
    });
  }

  /** Tu lista de seguimiento, al abrir el buscador o con «Actualizar». */
  const refreshWatch = (opts: { force?: boolean } = {}) => refreshQuotes(deps.getData().settings.market.watchlist, opts);

  // ---------- Clave del proveedor (cuadro nativo; la clave nunca pasa por aquí) ----------

  async function promptKey(): Promise<{ ok: boolean; message: string }> {
    if (!binding) return { ok: false, message: "Las cotizaciones en línea solo están en la app de Android." };
    let r: KeyResult;
    try {
      r = await binding.promptKey();
    } catch {
      return { ok: false, message: "No se pudo abrir el cuadro para la clave. Inténtalo otra vez." };
    }
    if (!r.saved) {
      const msg: Record<string, string> = {
        format: "Esa clave no tiene el formato de una clave de EODHD.",
        unauthorized: "EODHD no reconoce esa clave. Cópiala de tu cuenta en eodhd.com.",
        storage: "No se pudo guardar la clave en este móvil.",
        offline: "Sin conexión: no se pudo comprobar la clave.",
      };
      return { ok: false, message: r.error && r.error !== "cancelled" ? (msg[r.error] ?? msg.storage) : "" };
    }
    keyState.value = "set";
    let account: AccountInfo | null = null;
    try {
      account = r.account ? parseUser(JSON.stringify(r.account)) : null;
      if (account) accountAt = clock().getTime();
    } catch {
      account = null;
    }
    const keyErrors = new Set<MarketErrorKind>(["unauthorized", "no-key"]);
    const c = cache.value;
    await persist({
      ...c,
      account: account ?? c.account,
      cooldown: c.cooldown && keyErrors.has(c.cooldown.kind) ? null : c.cooldown,
      lastError: c.lastError && keyErrors.has(c.lastError.kind) ? null : c.lastError,
    });
    return { ok: true, message: account ? "" : "Clave guardada. Se comprobará en la próxima actualización." };
  }

  async function clearKey() {
    if (binding) await binding.clearKey();
    keyState.value = "none";
  }

  /** «Borrar todos los datos»: también la clave y la caché (que dice qué valores tienes). */
  async function wipe() {
    stopSchedule();
    try {
      await binding?.clearKey();
    } catch {
      /* sin clave guardada */
    }
    keyState.value = binding ? "none" : "unknown";
    cache.value = emptyCache();
    accountAt = 0;
    try {
      await deps.files.remove();
    } catch {
      /* no existía */
    }
  }

  // ---------- Refresco con la app abierta ----------

  let timer: ReturnType<typeof setTimeout> | null = null;
  let ticker: ReturnType<typeof setInterval> | null = null;
  /** App en segundo plano (evento «pause» de Android): nada de peticiones aunque el WebView siga «visible». */
  let paused = false;
  const visible = () => !paused && (typeof document === "undefined" || document.visibilityState === "visible");

  function stopSchedule() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function schedule() {
    stopSchedule();
    const ms = autoIntervalMs(cache.value.account);
    if (!enabled() || ms === null) return;
    timer = setTimeout(async () => {
      timer = null;
      if (visible()) await refresh();
      schedule();
    }, ms);
  }

  /** Al abrir la app, al volver a ella o al cambiar algo (encender, importar posiciones nuevas). */
  async function wake() {
    now.value = clock();
    if (!enabled() || !visible()) return stopSchedule();
    await refresh();
    schedule();
  }

  function onVisibility() {
    if (visible()) void wake();
    else stopSchedule();
  }

  function start() {
    ticker ??= setInterval(() => (now.value = clock()), 60_000);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
    void wake();
  }

  /** La app pasa a segundo plano: se para el refresco automático (nunca hay peticiones en segundo plano). */
  function pause() {
    paused = true;
    stopSchedule();
  }

  /** La app vuelve a primer plano: precios al día si toca. */
  function resume() {
    paused = false;
    return wake();
  }

  function stop() {
    stopSchedule();
    if (ticker) clearInterval(ticker);
    ticker = null;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
  }

  // ---------- Precios efectivos de la cartera ----------

  const quoteMap = computed(() => new Map(cache.value.quotes.map((q) => [q.code, q])));
  const rateMap = computed(() => new Map(cache.value.rates.map((r) => [r.currency, r])));

  const livePrices = computed((): Map<string, LivePrice> => {
    const d = deps.getData();
    const symbols = buildLedger(d.transactions.filter((t) => t.symbol)).positions.map((p) => p.symbol);
    const on = supported && d.settings.market.enabled;
    const codes = new Map(symbols.map((s) => [s, on && isQueryableIsin(s) ? (listingFor(s, d.settings.market, cache.value)?.code ?? null) : null]));
    return effectivePrices({
      symbols,
      manual: d.prices,
      txs: d.transactions,
      market: on ? { enabled: true, codes, quotes: quoteMap.value, rates: rateMap.value } : null,
      now: now.value,
    });
  });

  return {
    supported,
    cache: computed(() => cache.value),
    keyState: computed(() => keyState.value),
    refreshing: computed(() => refreshing.value),
    now: computed(() => now.value),
    enabled: computed(enabled),
    livePrices,
    priceEntries: computed(() => asPriceEntries(livePrices.value)),
    dayChanges: (positions: readonly { symbol: string; shares: Big }[]) => dayChanges(positions, livePrices.value, now.value),
    /** Listados encontrados para un ISIN (para elegir otro a mano). */
    candidates: (isin: string): Listing[] => cache.value.resolved.find((r) => r.isin === isin)?.listings ?? [],
    quoteOf: (code: string): Quote | undefined => quoteMap.value.get(code),
    rateOf: (cur: string): FxRate | undefined => rateMap.value.get(cur),
    init,
    refresh,
    pricesOn,
    search,
    chart,
    intraday,
    refreshQuotes,
    refreshWatch,
    callsLeft,
    promptKey,
    clearKey,
    wipe,
    start,
    stop,
    wake,
    pause,
    resume,
  };
}

function upsert(list: ResolvedIsin[], r: ResolvedIsin): ResolvedIsin[] {
  return [...list.filter((x) => x.isin !== r.isin), r].slice(-500);
}

function uniqueByCode<T extends { code: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((l) => (seen.has(l.code) ? false : (seen.add(l.code), true)));
}

/** Quita un listado sin precio de los encontrados automáticamente (no toca lo que elegiste a mano). */
function dropListing(list: ResolvedIsin[], code: string, overridden: ReadonlySet<string>): ResolvedIsin[] {
  return list.map((r) => (overridden.has(r.isin) || r.listings[0]?.code !== code ? r : { ...r, listings: r.listings.slice(1) }));
}

// ---------- Instancia de la app ----------

const CACHE_FILE = "market-cache.json";

export const marketFiles: MarketFiles = {
  async load() {
    try {
      const r = await Filesystem.readFile({ path: CACHE_FILE, directory: Directory.Data, encoding: Encoding.UTF8 });
      return typeof r.data === "string" ? r.data : await r.data.text();
    } catch {
      return null;
    }
  },
  async save(json) {
    await Filesystem.writeFile({ path: CACHE_FILE, directory: Directory.Data, data: json, encoding: Encoding.UTF8 });
  },
  async remove() {
    await Filesystem.deleteFile({ path: CACHE_FILE, directory: Directory.Data });
  },
};

export type Market = ReturnType<typeof createMarket>;

/** La de la app: plugin nativo en Android (o el simulado de las pruebas), datos del store. */
export const market = createMarket({ binding: createMarketBinding(), files: marketFiles, getData: () => store.data.value });
