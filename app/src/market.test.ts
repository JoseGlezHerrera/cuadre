/**
 * Cotizaciones en línea de extremo a extremo (sin red: transporte simulado). Además del comportamiento,
 * comprueba lo que de verdad sale del móvil: cada petición se revisa contra tus datos.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("./store", () => ({ store: { data: { value: null } } }));
vi.mock("@capacitor/filesystem", () => ({ Directory: {}, Encoding: {}, Filesystem: {} }));

import { importRows, loadDemo } from "./core/data";
import { parseTrCsv } from "./core/import/tr";
import { ECB_CURRENCIES } from "./core/market/ecb";
import { addWatch, setMarketEnabled, setOverride } from "./core/market/settings";
import { CODE_RE, ISIN_RE, MarketError, type MarketRequest } from "./core/market/types";
import { emptyData, type AppData } from "./core/types";
import { createMarket, type MarketFiles } from "./market";
import type { KeyResult, MarketBinding } from "./native/market";

const CSV = readFileSync(join(__dirname, "core", "__tests__", "fixtures", "sample.csv"), "utf8");
const NOW = new Date("2026-12-04T15:00:00Z"); // viernes: Nueva York y Fráncfort abiertas
const ACME = "US0000000001";
const NUEVA = "US0000000002";

const baseData = (): AppData => importRows(emptyData(), parseTrCsv(CSV).rows).data;
const on = (d: AppData) => setMarketEnabled(d, true, NOW);

const search: Record<string, unknown[]> = {
  [ACME]: [
    { Code: "ACME", Exchange: "US", Name: "Acme Corp", Type: "Common Stock", Currency: "USD", ISIN: ACME },
    { Code: "ACM", Exchange: "F", Name: "Acme Corp", Type: "Common Stock", Currency: "EUR", ISIN: ACME },
  ],
  [NUEVA]: [{ Code: "NUEV", Exchange: "US", Name: "Nueva SA <img src=x onerror=alert(1)>", Type: "Common Stock", Currency: "USD", ISIN: NUEVA }],
};
const prices: Record<string, number> = { "ACM.F": 40.5, "ACME.US": 47, "NUEV.US": 61.25 };
const ECB_CSV = "CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE\nUSD,EUR,2026-12-04,1.25";

type Handler = (req: MarketRequest) => { status: number; body: string } | Promise<{ status: number; body: string }>;
const ok = (b: unknown) => ({ status: 200, body: typeof b === "string" ? b : JSON.stringify(b) });

function defaultHandler(over: Partial<Record<MarketRequest["endpoint"], Handler>> = {}): Handler {
  return (req) => {
    const h = over[req.endpoint];
    if (h) return h(req);
    switch (req.endpoint) {
      case "eodhd.user":
        return ok({ name: "Ana", email: "ana@example.com", apiRequests: 0, apiRequestsDate: "2026-12-04", dailyRateLimit: 100000, subscriptionMode: "paid" });
      case "eodhd.search":
        return ok(search[req.query] ?? []);
      case "eodhd.realtime":
        return ok(
          req.codes
            .filter((c) => prices[c])
            .map((code) => ({ code, timestamp: Math.floor(NOW.getTime() / 1000) - 1200, close: prices[code], previousClose: prices[code] - 1 })),
        );
      case "ecb.fx":
        return ok(ECB_CSV);
      default:
        return { status: 404, body: "" };
    }
  };
}

function setup(opts: { data?: AppData; handler?: Handler; hasKey?: boolean; key?: KeyResult; clock?: () => Date } = {}) {
  const calls: MarketRequest[] = [];
  let data = opts.data ?? on(baseData());
  let hasKey = opts.hasKey ?? true;
  let handler = opts.handler ?? defaultHandler();
  const binding: MarketBinding = {
    transport: {
      async request(req) {
        calls.push(structuredClone(req));
        return handler(req);
      },
    },
    hasKey: async () => hasKey,
    promptKey: async () => {
      const r = opts.key ?? { saved: true, account: { apiRequests: 3, apiRequestsDate: "2026-12-04", dailyRateLimit: 20, subscriptionMode: "free" } };
      if (r.saved) hasKey = true;
      return r;
    },
    clearKey: async () => {
      hasKey = false;
    },
  };
  const disk: { file: string | null } = { file: null };
  const files: MarketFiles = {
    load: async () => disk.file,
    save: async (j) => {
      disk.file = j;
    },
    remove: async () => {
      disk.file = null;
    },
  };
  let t = NOW;
  const m = createMarket({ binding, files, getData: () => data, clock: opts.clock ?? (() => t) });
  return {
    m,
    calls,
    disk,
    setData: (d: AppData) => (data = d),
    setHandler: (h: Handler) => (handler = h),
    advance: (ms: number) => (t = new Date(t.getTime() + ms)),
    get data() {
      return data;
    },
  };
}

/** Todo lo que no debe salir nunca: importes, acciones, precios, saldos, IBAN, nombres, conceptos, fechas tuyas. */
function secretsOf(d: AppData): string[] {
  const out = new Set<string>();
  for (const t of d.transactions) {
    for (const v of [t.amount, t.fee, t.tax, t.shares, t.price, t.balance]) {
      if (!v) continue;
      out.add(v);
      out.add(v.replace(/^-/, ""));
      out.add(String(Number(v)));
      out.add(String(Math.abs(Number(v))));
    }
    for (const v of [t.counterpartyIban, t.counterpartyName, t.name, t.description, t.date, t.id]) if (v && v.length > 3) out.add(v);
  }
  out.delete("0");
  // El ISIN sí puede salir (es lo que se consulta), aunque aparezca dentro de un concepto
  const isins = new Set(d.transactions.map((t) => t.symbol).filter(Boolean));
  return [...out].map((s) => s.split(/[^A-Za-z0-9.@_-]+/).filter((tok) => !isins.has(tok)).join(" ")).filter(Boolean);
}

function expectOnlyPublicData(calls: MarketRequest[], d: AppData) {
  const held = new Set(d.transactions.map((t) => t.symbol).filter(Boolean));
  for (const c of calls) {
    switch (c.endpoint) {
      case "eodhd.realtime":
        expect(c.codes.every((x) => CODE_RE.test(x))).toBe(true);
        break;
      case "eodhd.eod":
        expect(CODE_RE.test(c.code)).toBe(true);
        break;
      case "eodhd.search":
        expect(ISIN_RE.test(c.query) && held.has(c.query)).toBe(true);
        break;
      case "eodhd.user":
        expect(Object.keys(c)).toEqual(["endpoint"]);
        break;
      case "ecb.fx":
        expect(c.currencies.every((x) => ECB_CURRENCIES.includes(x))).toBe(true);
        break;
    }
    // «limit» y «last» son constantes del protocolo (no salen de tus datos): se comprueban aparte
    if (c.endpoint === "eodhd.search") expect([20, 50]).toContain(c.limit);
    if (c.endpoint === "ecb.fx") expect([undefined, 30, 300]).toContain(c.last);
    const { endpoint: _e, ...args } = c as MarketRequest & { limit?: number; last?: number };
    delete args.limit;
    delete args.last;
    // Solo los valores (los nombres de los campos, como «from», son del protocolo)
    const tokens = new Set(JSON.stringify(Object.values(args)).split(/[^A-Za-z0-9.@_-]+/).filter(Boolean));
    for (const s of secretsOf(d)) {
      for (const tok of s.split(/[^A-Za-z0-9.@_-]+/).filter((x) => x.length > 0)) {
        if (/^\d+(\.\d+)?$/.test(tok) || tok.length > 3) expect(tokens.has(tok), `«${tok}» no debería salir en ${JSON.stringify(c)}`).toBe(false);
      }
    }
  }
}

describe("cotizaciones en línea: interruptor y clave", () => {
  it("apagadas: cero peticiones, se refresque como se refresque", async () => {
    const s = setup({ data: baseData() });
    await s.m.init();
    expect((await s.m.refresh()).status).toBe("off");
    expect((await s.m.refresh({ force: true })).status).toBe("off");
    await s.m.wake();
    expect(s.calls).toEqual([]);
    expect([...s.m.livePrices.value.values()].every((l) => l.source !== "live")).toBe(true);
  });

  it("sin plugin (versión web): no disponible y cero peticiones", async () => {
    const files: MarketFiles = { load: async () => null, save: async () => undefined, remove: async () => undefined };
    const m = createMarket({ binding: null, files, getData: () => on(baseData()), clock: () => NOW });
    await m.init();
    expect(m.supported).toBe(false);
    expect((await m.refresh({ force: true })).status).toBe("off");
  });

  it("sin clave: no se pide nada", async () => {
    const s = setup({ hasKey: false });
    await s.m.init();
    expect((await s.m.refresh({ force: true })).status).toBe("no-key");
    expect(s.calls).toEqual([]);
  });

  it("la clave se pone en el cuadro nativo: aquí solo llega la cuota (sin nombre ni correo)", async () => {
    const s = setup({ hasKey: false });
    await s.m.init();
    expect(await s.m.promptKey()).toEqual({ ok: true, message: "" });
    expect(s.m.keyState.value).toBe("set");
    expect(s.m.cache.value.account).toEqual({ dailyLimit: 20, used: 3, usedDate: "2026-12-04", plan: "free" });
    expect(s.disk.file).not.toContain("ana");
    const bad = setup({ hasKey: false, key: { saved: false, error: "unauthorized" } });
    await bad.m.init();
    expect((await bad.m.promptKey()).message).toContain("no reconoce");
    expect(bad.m.keyState.value).toBe("none");
  });
});

describe("cotizaciones en línea: precios de la cartera", () => {
  it("primera vez: cuota, listado de cada ISIN, precios en lote y cambio del BCE; solo datos públicos", async () => {
    const s = setup();
    await s.m.init();
    const r = await s.m.refresh();
    expect(r).toMatchObject({ status: "ok", updated: 2 });
    expect(s.calls.map((c) => c.endpoint)).toEqual(["eodhd.user", "eodhd.search", "eodhd.search", "eodhd.realtime", "ecb.fx"]);
    expect(s.calls[3]).toEqual({ endpoint: "eodhd.realtime", codes: ["ACM.F", "NUEV.US"] });
    expectOnlyPublicData(s.calls, s.data);

    const live = s.m.livePrices.value;
    expect(live.get(ACME)).toMatchObject({ source: "live", priceEur: "40.5", code: "ACM.F", status: "fresh" });
    // NUEVA cotiza en dólares: 61,25 $ / 1,25 = 49 €
    expect(live.get(NUEVA)).toMatchObject({ priceEur: "49", currency: "USD", nativePrice: "61.25" });
    expect(live.get(NUEVA)?.rate?.perEur).toBe("1.25");
    expect(s.m.cache.value.usage.calls).toBe(4);
    // El nombre del proveedor se guarda como texto, tal cual (la interfaz lo escapa)
    expect(s.m.candidates(NUEVA)[0].name).toContain("<img");
  });

  it("no repite lo que acaba de pedir; «Actualizar» sí, pasado un minuto", async () => {
    const s = setup();
    await s.m.init();
    await s.m.refresh();
    s.calls.length = 0;
    s.advance(30_000);
    await s.m.refresh();
    expect(s.calls.filter((c) => c.endpoint === "eodhd.realtime")).toEqual([]);
    s.advance(60_000);
    await s.m.refresh({ force: true });
    expect(s.calls.filter((c) => c.endpoint === "eodhd.realtime")).toHaveLength(1);
    expectOnlyPublicData(s.calls, s.data);
  });

  it("dos refrescos a la vez son uno", async () => {
    const s = setup();
    await s.m.init();
    await Promise.all([s.m.refresh(), s.m.refresh(), s.m.refresh({ force: true })]);
    expect(s.calls.filter((c) => c.endpoint === "eodhd.realtime")).toHaveLength(1);
  });

  it("sin cuota (402): se para hasta medianoche GMT, ni con «Actualizar»", async () => {
    const s = setup({ handler: defaultHandler({ "eodhd.realtime": () => ({ status: 402, body: "" }) }) });
    await s.m.init();
    const r = await s.m.refresh();
    expect(r.status).toBe("error");
    expect(r.error?.kind).toBe("quota");
    expect(s.m.cache.value.cooldown?.until).toBe("2026-12-05T00:01:00.000Z");
    s.calls.length = 0;
    s.advance(60 * 60_000);
    expect((await s.m.refresh({ force: true })).status).toBe("cooling");
    expect(s.calls).toEqual([]);
    s.advance(10 * 60 * 60_000); // ya es otro día en GMT
    s.setHandler(defaultHandler());
    expect((await s.m.refresh()).status).toBe("ok");
  });

  it("429: espera creciente; sin conexión o tiempo agotado: «Actualizar» puede reintentar", async () => {
    const s = setup({ handler: defaultHandler({ "eodhd.realtime": () => ({ status: 429, body: "" }) }) });
    await s.m.init();
    expect((await s.m.refresh()).error?.kind).toBe("rate-limit");
    expect((await s.m.refresh({ force: true })).status).toBe("cooling");

    const off = setup({
      handler: () => {
        throw new MarketError("offline", "Sin conexión");
      },
    });
    await off.m.init();
    expect((await off.m.refresh()).error?.kind).toBe("offline");
    expect((await off.m.refresh()).status).toBe("cooling");
    off.setHandler(defaultHandler());
    expect((await off.m.refresh({ force: true })).status).toBe("ok");
  });

  it("respuestas rotas o maliciosas: ningún precio inventado y la app sigue", async () => {
    for (const body of ["<html><script>alert(1)</script></html>", "[{\"code\":\"ACM.F\",\"close\":\"NaN\",\"timestamp\":1}]", "{", "[]", '{"code":"ACM.F","close":-1}']) {
      const s = setup({ handler: defaultHandler({ "eodhd.realtime": () => ok(body) }) });
      await s.m.init();
      const r = await s.m.refresh();
      expect(r.updated, body).toBe(0);
      expect(s.m.cache.value.quotes, body).toEqual([]);
      // Sin precio automático: el de la última operación del CSV, avisando
      expect(s.m.livePrices.value.get(ACME)?.source, body).toBe("csv");
    }
  });

  it("si el listado elegido no tiene precio, la próxima vez se prueba el siguiente", async () => {
    const s = setup({
      handler: defaultHandler({
        "eodhd.realtime": (req) =>
          req.endpoint === "eodhd.realtime" && req.codes.includes("ACM.F") ? { status: 404, body: "" } : defaultHandler()(req),
      }),
    });
    await s.m.init();
    await s.m.refresh();
    expect(s.m.candidates(ACME).map((l) => l.code)).toEqual(["ACME.US"]);
    s.advance(60_000);
    await s.m.refresh({ force: true });
    expect(s.m.livePrices.value.get(ACME)).toMatchObject({ code: "ACME.US", priceEur: "37.6" });
  });

  it("lo que eliges a mano manda, y «sin cotización automática» no pide nada de ese valor", async () => {
    const s = setup();
    s.setData(setOverride(setOverride(on(baseData()), ACME, null, NOW), NUEVA, { code: "NUEV.US", currency: "USD", name: "Nueva" }, NOW));
    await s.m.init();
    await s.m.refresh();
    expect(s.calls.filter((c) => c.endpoint === "eodhd.search")).toEqual([]);
    expect(s.calls.find((c) => c.endpoint === "eodhd.realtime")).toEqual({ endpoint: "eodhd.realtime", codes: ["NUEV.US"] });
    expect(s.m.livePrices.value.get(ACME)?.source).toBe("csv");
  });

  it("plan gratis casi agotado: solo lo que cabe en la cuota", async () => {
    const s = setup({
      handler: defaultHandler({
        "eodhd.user": () => ok({ apiRequests: 17, apiRequestsDate: "2026-12-04", dailyRateLimit: 20, subscriptionMode: "free" }),
      }),
    });
    await s.m.init();
    const r = await s.m.refresh();
    // 3 llamadas: 2 búsquedas + 1 precio; el otro precio queda para cuando haya cuota
    expect(s.calls.filter((c) => c.endpoint.startsWith("eodhd.") && c.endpoint !== "eodhd.user")).toHaveLength(3);
    expect(r.overBudget).toBe(1);
  });

  it("los datos de ejemplo no salen nunca (sus ISIN son inventados)", async () => {
    const s = setup({ data: on(loadDemo(emptyData(), NOW)) });
    await s.m.init();
    await s.m.refresh({ force: true });
    expect(s.calls.filter((c) => c.endpoint !== "eodhd.user")).toEqual([]);
  });

  it("«Borrar todos los datos» quita también la clave y la caché", async () => {
    const s = setup();
    await s.m.init();
    await s.m.refresh();
    expect(s.disk.file).toContain("ACM.F");
    await s.m.wipe();
    expect(s.disk.file).toBeNull();
    expect(s.m.keyState.value).toBe("none");
    expect(s.m.cache.value.quotes).toEqual([]);
  });

  it("el plan no deja buscar un valor: se avisa una vez y no se reintenta en cada refresco", async () => {
    const s = setup({ handler: defaultHandler({ "eodhd.search": () => ({ status: 403, body: "" }) }) });
    await s.m.init();
    expect((await s.m.refresh()).status).toBe("ok");
    expect(s.m.cache.value.lastError?.kind).toBe("forbidden");
    expect(s.m.cache.value.cooldown).toBeNull();
    s.calls.length = 0;
    s.advance(60_000);
    await s.m.refresh({ force: true });
    expect(s.calls.filter((c) => c.endpoint === "eodhd.search")).toEqual([]);
  });

  it("en segundo plano no hay peticiones, ni con el temporizador; al volver, sí", async () => {
    vi.useFakeTimers();
    try {
      const s = setup();
      await s.m.init();
      s.m.start();
      await vi.waitFor(() => expect(s.calls.some((c) => c.endpoint === "eodhd.realtime")).toBe(true));
      s.m.pause();
      s.calls.length = 0;
      s.advance(20 * 60_000);
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect(s.calls).toEqual([]);
      await s.m.resume();
      expect(s.calls.map((c) => c.endpoint)).toContain("eodhd.realtime");
      // Con la app delante, cada 15 min (plan de pago)
      s.calls.length = 0;
      s.advance(15 * 60_000);
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(s.calls.map((c) => c.endpoint)).toContain("eodhd.realtime");
      s.m.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("caché dañada al arrancar: se ignora", async () => {
    const s = setup();
    s.disk.file = '{"version":1,"quotes":[{"code":"ACM.F","price":"1e999"}]';
    await s.m.init();
    expect(s.m.cache.value.quotes).toEqual([]);
  });
});

describe("precio de un día (compras de los planes)", () => {
  const SERIES = "CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE\nUSD,EUR,2026-10-30,1.20\nUSD,EUR,2026-11-02,1.25\nUSD,EUR,2026-12-03,1.30";
  const BARS: Record<string, { date: string; close: number }[]> = {
    "ACM.F": [
      { date: "2026-11-02", close: 38 },
      { date: "2026-12-01", close: 40 },
    ],
    "NUEV.US": [{ date: "2026-11-02", close: 60 }],
  };
  const handler = defaultHandler({
    "eodhd.eod": (req) => (req.endpoint === "eodhd.eod" ? ok(BARS[req.code] ?? []) : { status: 404, body: "" }),
    "ecb.fx": (req) => ok(req.endpoint === "ecb.fx" && req.last ? SERIES : ECB_CSV),
  });

  it("cierres en una ventana que acaba hoy y cambio del BCE en serie: nunca se envían las fechas de tus compras", async () => {
    const s = setup({ handler });
    await s.m.init();
    await s.m.refresh();
    s.calls.length = 0;
    const got = await s.m.pricesOn([
      { isin: ACME, date: "2026-11-02" },
      { isin: ACME, date: "2026-12-02" },
      { isin: NUEVA, date: "2026-11-02" },
    ]);
    expect(got.get(`${ACME}|2026-11-02`)).toMatchObject({ priceEur: "38", date: "2026-11-02", source: "close" });
    // El 2 de diciembre no hay cierre en la serie: el anterior más cercano (1 dic)
    expect(got.get(`${ACME}|2026-12-02`)).toMatchObject({ priceEur: "40", date: "2026-12-01" });
    // 60 $ al cambio del 2 de noviembre (1,25) = 48 €
    expect(got.get(`${NUEVA}|2026-11-02`)).toMatchObject({ priceEur: "48", currency: "USD", nativePrice: "60" });
    expect(s.calls).toEqual([
      { endpoint: "eodhd.eod", code: "ACM.F", from: "2026-10-25", to: "2026-12-04" },
      { endpoint: "eodhd.eod", code: "NUEV.US", from: "2026-10-25", to: "2026-12-04" },
      { endpoint: "ecb.fx", currencies: ["USD"], last: 30 },
    ]);
    expect(JSON.stringify(s.calls)).not.toMatch(/2026-11-02|2026-12-02/);
    expectOnlyPublicData(s.calls, s.data);
    // Otra vez el mismo día: de la caché, sin peticiones
    s.calls.length = 0;
    await s.m.pricesOn([{ isin: ACME, date: "2026-11-02" }]);
    expect(s.calls).toEqual([]);
  });

  it("una compra de hace meses: ventana de un año y 300 observaciones del BCE", async () => {
    const s = setup({ handler });
    await s.m.init();
    await s.m.refresh();
    s.calls.length = 0;
    await s.m.pricesOn([{ isin: NUEVA, date: "2026-03-02" }]);
    expect(s.calls[0]).toEqual({ endpoint: "eodhd.eod", code: "NUEV.US", from: "2025-11-29", to: "2026-12-04" });
  });

  it("hoy, con la bolsa abierta: el precio en bolsa de hoy, sin pedir cierres", async () => {
    const s = setup({ handler });
    await s.m.init();
    await s.m.refresh();
    s.calls.length = 0;
    const got = await s.m.pricesOn([{ isin: ACME, date: "2026-12-04" }]);
    expect(got.get(`${ACME}|2026-12-04`)).toMatchObject({ priceEur: "40.5", source: "live" });
    expect(s.calls).toEqual([]);
  });

  it("apagadas o sin clave: ni una petición, y sin precio (la compra espera)", async () => {
    const off = setup({ data: baseData(), handler });
    await off.m.init();
    expect((await off.m.pricesOn([{ isin: ACME, date: "2026-11-02" }])).size).toBe(0);
    expect(off.calls).toEqual([]);
    const nokey = setup({ hasKey: false, handler });
    await nokey.m.init();
    expect((await nokey.m.pricesOn([{ isin: ACME, date: "2026-11-02" }])).size).toBe(0);
    expect(nokey.calls).toEqual([]);
  });
});

describe("buscador de mercado", () => {
  const SEARCH = [
    { Code: "NVDA", Exchange: "US", Name: "NVIDIA Corporation", Type: "Common Stock", Currency: "USD", ISIN: "US67066G1040" },
    { Code: "NVD", Exchange: "F", Name: "NVIDIA Corporation", Type: "Common Stock", Currency: "EUR", ISIN: "US67066G1040" },
  ];
  const handler = defaultHandler({
    "eodhd.search": (req) => ok(req.endpoint === "eodhd.search" && req.query.toLowerCase().startsWith("nvidia") ? SEARCH : search[(req as { query: string }).query] ?? []),
    "eodhd.eod": () => ok([{ date: "2026-12-03", close: 140 }, { date: "2026-12-04", close: 142 }]),
    "eodhd.intraday": () => ok([{ timestamp: 1_796_390_000, close: 141 }]),
  });

  it("solo sale lo escrito (limpio); repetirla, aunque cambien mayúsculas o acentos, no gasta", async () => {
    const s = setup({ handler });
    await s.m.init();
    s.calls.length = 0;
    const r = await s.m.search("  NVIDIA<script> ");
    expect(r.map((l) => l.code)).toEqual(["NVD.F"]);
    expect(s.calls).toEqual([{ endpoint: "eodhd.search", query: "NVIDIA script", limit: 20 }]);
    await s.m.search("nvidia SCRIPT");
    expect(s.calls).toHaveLength(1);
    expect(await s.m.search("n")).toEqual([]); // menos de 2 letras: ni se pide
    expect(s.calls).toHaveLength(1);
    expect(s.m.cache.value.usage.calls).toBeGreaterThanOrEqual(1);
  });

  it("sin cuota, sin clave o con las cotizaciones apagadas: se explica y no se pide nada", async () => {
    const quota = setup({
      handler: defaultHandler({ "eodhd.user": () => ok({ apiRequests: 20, apiRequestsDate: "2026-12-04", dailyRateLimit: 20, subscriptionMode: "free" }) }),
    });
    await quota.m.init();
    await quota.m.refresh();
    quota.calls.length = 0;
    await expect(quota.m.search("apple")).rejects.toMatchObject({ kind: "quota" });
    expect(quota.calls).toEqual([]);
    const off = setup({ data: baseData(), handler });
    await off.m.init();
    await expect(off.m.search("apple")).rejects.toMatchObject({ kind: "unavailable" });
    const nokey = setup({ hasKey: false, handler });
    await nokey.m.init();
    await expect(nokey.m.search("apple")).rejects.toMatchObject({ kind: "no-key" });
    expect([...off.calls, ...nokey.calls]).toEqual([]);
  });

  it("gráfica: una petición por valor y día, con una ventana fija; la intradía cuesta 5 y se guarda 10 min", async () => {
    const s = setup({ handler });
    await s.m.init();
    s.calls.length = 0;
    expect(await s.m.chart("NVD.F")).toHaveLength(2);
    await s.m.chart("NVD.F");
    expect(s.calls).toEqual([{ endpoint: "eodhd.eod", code: "NVD.F", from: "1996-12-11", to: "2026-12-04" }]);
    const before = s.m.cache.value.usage.calls;
    await s.m.intraday("NVD.F");
    await s.m.intraday("NVD.F");
    const intra = s.calls.filter((c) => c.endpoint === "eodhd.intraday");
    expect(intra).toHaveLength(1);
    const to = Math.floor(NOW.getTime() / 1000);
    expect(intra[0]).toEqual({ endpoint: "eodhd.intraday", code: "NVD.F", from: to - 36 * 3600, to });
    expect(s.m.cache.value.usage.calls - before).toBe(5);
  });

  it("plan gratuito: la gráfica pide solo el último año (lo que da) y la intradía ni se pide", async () => {
    const free = defaultHandler({
      "eodhd.user": () => ok({ apiRequests: 3, apiRequestsDate: "2026-12-04", dailyRateLimit: 20, extraLimit: 500, subscriptionMode: "free" }),
      "eodhd.eod": handler,
      "eodhd.intraday": handler,
    });
    const s = setup({ handler: free });
    await s.m.init();
    await s.m.refresh();
    expect(s.m.cache.value.account?.plan).toBe("free");
    s.calls.length = 0;
    const before = s.m.cache.value.usage.calls;
    await s.m.chart("NVD.F");
    expect(s.calls).toEqual([{ endpoint: "eodhd.eod", code: "NVD.F", from: "2025-12-04", to: "2026-12-04" }]);
    await expect(s.m.intraday("NVD.F")).rejects.toMatchObject({ kind: "forbidden" });
    expect(s.calls).toHaveLength(1);
    expect(s.m.cache.value.usage.calls - before).toBe(1);
  });

  it("intradía no incluida en el plan (403): se dice y no rompe nada", async () => {
    const s = setup({ handler: defaultHandler({ "eodhd.intraday": () => ({ status: 403, body: "" }) }) });
    await s.m.init();
    await expect(s.m.intraday("NVD.F")).rejects.toMatchObject({ kind: "forbidden" });
    expect(s.m.cache.value.cooldown).toBeNull();
  });

  it("lista de seguimiento: precios en lote, solo de lo que toca", async () => {
    const s = setup({ handler });
    s.setData(addWatch(addWatch(on(baseData()), { code: "NVD.F", name: "NVIDIA", isin: "US67066G1040", currency: "EUR", type: "stock" }, NOW), { code: "ACME.US", name: "Acme", isin: ACME, currency: "USD", type: "stock" }, NOW));
    await s.m.init();
    s.calls.length = 0;
    expect(await s.m.refreshWatch()).toBe(1); // NVD.F no existe en el simulado: solo ACME.US
    expect(s.calls).toEqual([{ endpoint: "eodhd.realtime", codes: ["NVD.F", "ACME.US"] }]);
    s.calls.length = 0;
    await s.m.refreshWatch();
    // ACME.US recién pedido: solo se vuelve a probar NVD.F
    expect(s.calls).toEqual([{ endpoint: "eodhd.realtime", codes: ["NVD.F"] }]);
  });
});
