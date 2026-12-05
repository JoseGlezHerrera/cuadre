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
import { emptyCache, readCache, serializeCache, type MarketCache, type ResolvedIsin } from "./core/market/cache";
import { addDaysIso, todayUtcIso } from "./core/market/dates";
import { fetchRates, fxCurrencyOf } from "./core/market/ecb";
import { createEodhd, parseUser } from "./core/market/eodhd";
import { autoIntervalMs, cooldownAfter, coolingDown, dueListings } from "./core/market/refresh";
import { isQueryableIsin, listingFor } from "./core/market/settings";
import { MarketError, type AccountInfo, type FxRate, type Listing, type MarketErrorKind, type Quote } from "./core/market/types";
import { asPriceEntries, dayChanges, effectivePrices, type LivePrice } from "./core/market/valuation";
import type { Big } from "./core/money";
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

    // 2. Encontrar el listado de los ISIN nuevos (1 llamada cada uno)
    const isins = heldIsins(data);
    const overridden = new Set(data.settings.market.overrides.map((o) => o.isin));
    let resolved = c.resolved;
    for (const isin of isins) {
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
    inflight = run(!!opts.force).finally(() => {
      inflight = null;
      refreshing.value = false;
    });
    return inflight;
  }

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
