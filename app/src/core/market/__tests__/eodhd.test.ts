import { describe, expect, it } from "vitest";
import {
  REALTIME_BATCH,
  createEodhd,
  errorFor,
  navQuote,
  normCurrency,
  parseEod,
  parseRealtime,
  parseSearch,
  parseUser,
  rankListings,
} from "../eodhd";
import { MarketError, type Listing, type MarketRequest, type MarketResponse, type MarketTransport, type Quote } from "../types";

const NOW = new Date("2026-12-04T15:00:00Z");
const TS = Math.floor(Date.parse("2026-12-04T14:40:00Z") / 1000);

function fakeTransport(handler: (req: MarketRequest) => MarketResponse | Promise<MarketResponse>) {
  const calls: MarketRequest[] = [];
  const t: MarketTransport = {
    async request(req) {
      calls.push(req);
      return handler(req);
    },
  };
  return { t, calls };
}
const ok = (body: unknown): MarketResponse => ({ status: 200, body: typeof body === "string" ? body : JSON.stringify(body) });
const rt = (code: string, close: unknown, extra: Record<string, unknown> = {}) => ({
  code,
  timestamp: TS,
  gmtoffset: 0,
  open: 1,
  high: 1,
  low: 1,
  close,
  volume: 10,
  previousClose: 100,
  change: 1,
  change_p: 1,
  ...extra,
});
const L = (code: string, currency = "USD", type: Listing["type"] = "stock") => ({ code, currency, type });

describe("EODHD: precios en directo", () => {
  it("un valor (objeto) y varios (lista), con precio y cierre anterior exactos", () => {
    const one = parseRealtime(JSON.stringify(rt("NVDA.US", 182.55)), [L("NVDA.US")], NOW);
    const q = one.get("NVDA.US") as Quote;
    expect(q).toMatchObject({ code: "NVDA.US", price: "182.55", previousClose: "100", currency: "USD", kind: "live" });
    expect(q.at).toBe("2026-12-04T14:40:00.000Z");
    expect(q.fetchedAt).toBe(NOW.toISOString());

    const many = parseRealtime(JSON.stringify([rt("NVDA.US", 182.55), rt("NVD.F", "155.3")]), [L("NVDA.US"), L("NVD.F", "EUR")], NOW);
    expect((many.get("NVD.F") as Quote).price).toBe("155.3");
    expect((many.get("NVD.F") as Quote).currency).toBe("EUR");
  });

  it("«NA», NaN, negativos, cero, cifras absurdas o fechas imposibles: error de ese valor, nunca un precio", () => {
    const bad = [
      rt("A.US", "NA"),
      rt("B.US", "NaN"),
      rt("C.US", -5),
      rt("D.US", 0),
      rt("E.US", 1e12),
      rt("F.US", "1e3"),
      rt("G.US", 10, { timestamp: "NA" }),
      rt("H.US", 10, { timestamp: TS + 10 * 86_400 }),
      rt("I.US", true),
      rt("J.US", "<script>alert(1)</script>"),
    ];
    const listings = bad.map((b) => L(b.code));
    const r = parseRealtime(JSON.stringify(bad), listings, NOW);
    for (const l of listings) expect(r.get(l.code), l.code).toBeInstanceOf(MarketError);
  });

  it("cierre anterior inválido: precio sí, variación no", () => {
    const r = parseRealtime(JSON.stringify(rt("A.US", 10, { previousClose: "NA" })), [L("A.US")], NOW);
    expect((r.get("A.US") as Quote).previousClose).toBeNull();
  });

  it("lo que no se pidió se ignora y lo que falta es «no encontrado»", () => {
    const r = parseRealtime(JSON.stringify([rt("EVIL.US", 1), rt("A.US", 2)]), [L("A.US"), L("B.US")], NOW);
    expect(r.has("EVIL.US")).toBe(false);
    expect((r.get("B.US") as MarketError).kind).toBe("not-found");
  });

  it("respuestas rotas: HTML, JSON cortado, otro tipo", () => {
    for (const body of ["<html><body>Error</body></html>", '{"code":"A.US",', "42", "null", '"texto"', ""]) {
      expect(() => parseRealtime(body, [L("A.US")], NOW), body).toThrow(MarketError);
    }
  });

  it("una respuesta gigante se rechaza sin procesarla", () => {
    expect(() => parseRealtime(`[${"1,".repeat(1_100_000)}1]`, [L("A.US")], NOW)).toThrow(MarketError);
  });
});

describe("EODHD: búsqueda y elección del listado", () => {
  const results = [
    { Code: "NVDA", Exchange: "US", Name: "NVIDIA Corporation", Type: "Common Stock", Country: "USA", Currency: "USD", ISIN: "US67066G1040" },
    { Code: "NVD", Exchange: "XETRA", Name: "NVIDIA Corporation", Type: "Common Stock", Country: "Germany", Currency: "EUR", ISIN: "US67066G1040" },
    { Code: "NVD", Exchange: "F", Name: "NVIDIA Corporation", Type: "Common Stock", Country: "Germany", Currency: "EUR", ISIN: "US67066G1040" },
    { Code: "NVDA", Exchange: "MX", Name: "NVIDIA", Type: "Common Stock", Country: "Mexico", Currency: "MXN", ISIN: "US67066G1040" },
  ];

  it("lee y limpia: códigos en mayúsculas, nombres sin control, duplicados fuera", () => {
    const evil = { Code: "x‮Y", Exchange: "US", Name: "A\u0000B", Type: "ETF", Currency: "USD" };
    const l = parseSearch(JSON.stringify([...results, results[0], evil, { Code: "OK", Exchange: "US", Name: "<b>Hola</b>‮", Type: "ETF", Currency: "usd" }]));
    expect(l.map((x) => x.code)).toEqual(["NVDA.US", "NVD.XETRA", "NVD.F", "NVDA.MX", "OK.US"]);
    // El HTML se conserva como texto (la interfaz lo pinta escapado); el control y el bidi no
    expect(l[4].name).toBe("<b>Hola</b>");
    expect(l[4].currency).toBe("USD");
    expect(l[4].type).toBe("etf");
  });

  it("descarta lo que no es un listado válido", () => {
    const l = parseSearch(
      JSON.stringify([
        { Code: "", Exchange: "US", Currency: "USD" },
        { Code: "A B", Exchange: "US", Currency: "USD" },
        { Code: "A", Exchange: "U$", Currency: "USD" },
        { Code: "A", Exchange: "US", Currency: "DOLLARS" },
        { Code: "A", Exchange: "US" },
        "texto",
        null,
        [1, 2],
      ]),
    );
    expect(l).toEqual([]);
  });

  it("acciones de fuera de Europa: Fráncfort (hasta las 22:00) antes que Xetra; luego su bolsa en su moneda", () => {
    const r = rankListings("US67066G1040", parseSearch(JSON.stringify(results)));
    expect(r.map((x) => x.code)).toEqual(["NVD.F", "NVD.XETRA", "NVDA.US", "NVDA.MX"]);
  });

  it("valores europeos: Xetra primero; fondos: su valor liquidativo; nunca listados de otro ISIN", () => {
    const eu = parseSearch(
      JSON.stringify([
        { Code: "SAP", Exchange: "F", Type: "Common Stock", Currency: "EUR", ISIN: "DE0007164600" },
        { Code: "SAP", Exchange: "XETRA", Type: "Common Stock", Currency: "EUR", ISIN: "DE0007164600" },
        { Code: "OTHER", Exchange: "XETRA", Type: "Common Stock", Currency: "EUR", ISIN: "DE0000000001" },
      ]),
    );
    expect(rankListings("DE0007164600", eu).map((x) => x.code)).toEqual(["SAP.XETRA", "SAP.F"]);
    const fund = parseSearch(
      JSON.stringify([
        { Code: "FEP6", Exchange: "F", Type: "FUND", Currency: "EUR", ISIN: "IE00BYX5MX67" },
        { Code: "IE00BYX5MX67", Exchange: "EUFUND", Type: "FUND", Currency: "EUR", ISIN: "IE00BYX5MX67" },
      ]),
    );
    expect(rankListings("IE00BYX5MX67", fund)[0]).toMatchObject({ code: "IE00BYX5MX67.EUFUND", type: "fund" });
  });

  it("monedas: los peniques de Londres no se confunden con libras", () => {
    expect(normCurrency("GBp")).toBe("GBX");
    expect(normCurrency("GBX")).toBe("GBX");
    expect(normCurrency("GBP")).toBe("GBP");
    expect(normCurrency("eur")).toBe("EUR");
    expect(normCurrency("€")).toBeNull();
  });
});

describe("EODHD: valor liquidativo de fondos y cuenta", () => {
  it("el último valor publicado (no uno futuro) y el anterior para la variación", () => {
    const bars = parseEod(
      JSON.stringify([
        { date: "2026-12-03", close: 16.65 },
        { date: "2026-12-02", close: "16.6" },
        { date: "2026-12-05", close: 99 },
        { date: "2026-13-01", close: 1 },
        { date: "2026-12-01", close: "NA" },
      ]),
    );
    expect(bars.map((b) => b.date)).toEqual(["2026-12-02", "2026-12-03", "2026-12-05"]);
    const q = navQuote(bars, "IE00BYX5MX67.EUFUND", "EUR", NOW) as Quote;
    expect(q).toMatchObject({ price: "16.65", previousClose: "16.6", kind: "nav", at: "2026-12-03T00:00:00.000Z" });
    expect(navQuote([], "X.EUFUND", "EUR", NOW)).toBeInstanceOf(MarketError);
  });

  it("de la cuenta solo se queda la cuota: ni nombre ni correo", () => {
    const a = parseUser(
      JSON.stringify({ name: "Ana", email: "ana@example.com", apiRequests: 7, apiRequestsDate: "2026-12-04", dailyRateLimit: 20, extraLimit: 5, subscriptionMode: "free" }),
    );
    expect(a).toEqual({ dailyLimit: 25, used: 7, usedDate: "2026-12-04", plan: "free" });
    expect(JSON.stringify(a)).not.toContain("ana");
    expect(() => parseUser(JSON.stringify({ apiRequests: "7" }))).toThrow(MarketError);
  });

  it("errores HTTP con su significado", () => {
    expect(errorFor(401).kind).toBe("unauthorized");
    expect(errorFor(402).kind).toBe("quota");
    expect(errorFor(403).kind).toBe("forbidden");
    expect(errorFor(404).kind).toBe("not-found");
    expect(errorFor(429).kind).toBe("rate-limit");
    expect(errorFor(500).kind).toBe("server");
    expect(errorFor(302).kind).toBe("server");
  });
});

describe("EODHD: proveedor sobre el transporte", () => {
  it("agrupa los precios en peticiones de 15 y pide los fondos aparte, con una ventana de fechas fija", async () => {
    const codes = Array.from({ length: REALTIME_BATCH + 1 }, (_, i) => `T${i}.US`);
    const { t, calls } = fakeTransport((req) => {
      if (req.endpoint === "eodhd.realtime") return ok(req.codes.map((c) => rt(c, 10)));
      if (req.endpoint === "eodhd.eod") return ok([{ date: "2026-12-03", close: 16.65 }]);
      throw new Error("inesperado");
    });
    const p = createEodhd(t);
    const r = await p.quotes([...codes.map((c) => L(c)), L("IE00BYX5MX67.EUFUND", "EUR", "fund")], NOW);
    expect(calls.map((c) => c.endpoint)).toEqual(["eodhd.realtime", "eodhd.realtime", "eodhd.eod"]);
    expect((calls[0] as { codes: string[] }).codes).toHaveLength(REALTIME_BATCH);
    expect(calls[2]).toEqual({ endpoint: "eodhd.eod", code: "IE00BYX5MX67.EUFUND", from: "2026-11-20", to: "2026-12-04" });
    expect([...r.values()].every((v) => !(v instanceof MarketError))).toBe(true);
    expect(p.cost([...codes.map((c) => L(c)), L("IE00BYX5MX67.EUFUND", "EUR", "fund")])).toBe(17);
  });

  it("un valor desconocido no tumba a los demás: se repite de uno en uno", async () => {
    const { t, calls } = fakeTransport((req) => {
      if (req.endpoint !== "eodhd.realtime") throw new Error("inesperado");
      if (req.codes.includes("BAD.US")) return req.codes.length > 1 ? { status: 404, body: "" } : { status: 404, body: '{"error":"x"}' };
      return ok(req.codes.map((c) => rt(c, 10)));
    });
    const r = await createEodhd(t).quotes([L("A.US"), L("BAD.US"), L("C.US")], NOW);
    expect(calls).toHaveLength(4);
    expect((r.get("A.US") as Quote).price).toBe("10");
    expect((r.get("BAD.US") as MarketError).kind).toBe("not-found");
    expect((r.get("C.US") as Quote).price).toBe("10");
  });

  it("sin cuota (402) se para: ni más lotes ni fondos", async () => {
    const codes = Array.from({ length: 20 }, (_, i) => L(`T${i}.US`));
    const { t, calls } = fakeTransport(() => ({ status: 402, body: "" }));
    const r = await createEodhd(t).quotes([...codes, L("X.EUFUND", "EUR", "fund")], NOW);
    expect(calls).toHaveLength(1);
    expect([...r.values()].every((v) => v instanceof MarketError && v.kind === "quota")).toBe(true);
    expect(r.size).toBe(21);
  });

  it("errores del transporte (sin conexión, tiempo agotado) llegan tal cual", async () => {
    const t: MarketTransport = {
      request: async () => {
        throw new MarketError("timeout", "Tiempo agotado");
      },
    };
    const r = await createEodhd(t).quotes([L("A.US"), L("B.EUFUND", "EUR", "fund")], NOW);
    expect((r.get("A.US") as MarketError).kind).toBe("timeout");
    expect((r.get("B.EUFUND") as MarketError).kind).toBe("timeout");
  });

  it("buscar por ISIN pide solo el ISIN; un ISIN mal formado ni se envía", async () => {
    const { t, calls } = fakeTransport(() => ok([]));
    expect(await createEodhd(t).findByIsin("US67066G1040")).toEqual([]);
    expect(calls).toEqual([{ endpoint: "eodhd.search", query: "US67066G1040", limit: 50 }]);
    await expect(createEodhd(t).findByIsin("US67066G1040; DROP")).rejects.toThrow(MarketError);
    expect(calls).toHaveLength(1);
  });
});
