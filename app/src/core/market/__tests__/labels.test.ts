import { describe, expect, it } from "vitest";
import { DECIMAL_RE } from "../../money";
import { ago, dayName, exchangeName, fxText, nativeMoney, priceNote, whenText } from "../labels";
import { effectivePrices, type LivePrice } from "../valuation";

const NOW = new Date("2026-12-04T15:00:00Z");
const hhmm = (iso: string) => new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

const base: LivePrice = {
  symbol: "US0000000001",
  priceEur: "40",
  source: "live",
  status: "fresh",
  at: "2026-12-04T14:40:00.000Z",
  code: "ACME.US",
  currency: "USD",
  nativePrice: "47",
  rate: { currency: "USD", perEur: "1.175", date: "2026-12-03", fetchedAt: "2026-12-04T09:00:00.000Z" },
  prevCloseEur: "39",
  sessionDay: "2026-12-04",
};

describe("textos de las cotizaciones", () => {
  it("cuánto hace", () => {
    expect(ago("2026-12-04T14:59:30Z", NOW)).toBe("hace un momento");
    expect(ago("2026-12-04T15:05:00Z", NOW)).toBe("hace un momento"); // reloj del móvil atrasado
    expect(ago("2026-12-04T14:42:00Z", NOW)).toBe("hace 18 min");
    expect(ago("2026-12-04T12:00:00Z", NOW)).toBe("hace 3 h");
    expect(ago("2026-12-03T12:00:00Z", NOW)).toBe("hace 1 día");
    expect(ago("2026-11-30T12:00:00Z", NOW)).toBe("hace 4 días");
    expect(ago("no es una fecha", NOW)).toBe("");
  });

  it("días y bolsas", () => {
    expect(dayName("2026-12-04")).toBe("vie, 4 dic");
    expect(dayName("2026-12-04T00:00:00.000Z")).toBe("vie, 4 dic");
    expect(exchangeName("ACM.F")).toBe("Fráncfort");
    expect(exchangeName("IE00BYX5MX67.EUFUND")).toBe("Fondos (valor liquidativo)");
    expect(exchangeName("RARO.XYZ")).toBe("XYZ");
    expect(whenText("2026-12-04T14:40:00Z", NOW)).toBe(hhmm("2026-12-04T14:40:00Z"));
    expect(whenText("2026-11-27T21:00:00Z", NOW)).toMatch(/^vie, 27 nov, \d\d:\d\d$/);
  });

  it("de dónde sale cada precio, siempre con su hora o su día", () => {
    expect(priceNote(base, NOW)).toEqual({ text: `En bolsa: precio de las ${hhmm(base.at)} (hace 20 min)`, tone: "ok" });
    expect(priceNote({ ...base, status: "closed", at: "2026-11-27T21:00:00Z" }, NOW).text).toMatch(/^Mercado cerrado: último precio del vie, 27 nov, /);
    expect(priceNote({ ...base, source: "nav", status: "nav", at: "2026-12-03T00:00:00.000Z" }, NOW).text).toBe("Valor liquidativo del jue, 3 dic");
    expect(priceNote({ ...base, status: "stale", at: "2026-12-01T20:00:00Z" }, NOW)).toMatchObject({ tone: "warn" });
    expect(priceNote({ ...base, source: "csv", status: "fallback", at: "2026-05-10T00:00:00.000Z" }, NOW)).toEqual({
      text: "Sin precio automático: el de tu última operación (dom, 10 may)",
      tone: "warn",
    });
    expect(priceNote({ ...base, source: "manual", status: "manual", at: "2026-12-02T10:00:00.000Z" }, NOW).text).toBe("Precio puesto a mano el mié, 2 dic");
  });

  it("el cambio aplicado se ve", () => {
    expect(nativeMoney("47", "USD")).toBe("47,00 $");
    expect(nativeMoney("4512.5", "GBX")).toBe("4512,50 p");
    expect(nativeMoney("12.3456789", "CHF")).toBe("12,3457 CHF");
    expect(fxText(base)).toBe("1 € = 1,175 $ (BCE, jue, 3 dic)");
    expect(fxText({ currency: "GBX", rate: { currency: "GBP", perEur: "0.8312", date: "2026-12-03", fetchedAt: "" } })).toBe(
      "1 € = 83,12 p (BCE, jue, 3 dic)",
    );
    expect(fxText({ currency: "EUR", rate: null })).toBe("");
  });
});

describe("precio por acción convertido", () => {
  it("con 10 decimales, válido para el simulador, y el valor sale exacto al céntimo", () => {
    const live = effectivePrices({
      symbols: ["US0000000001"],
      manual: [],
      txs: [],
      market: {
        enabled: true,
        codes: new Map([["US0000000001", "ACME.US"]]),
        quotes: new Map([
          ["ACME.US", { code: "ACME.US", price: "100", previousClose: "99", currency: "USD", at: "2026-12-04T14:40:00.000Z", fetchedAt: "2026-12-04T15:00:00.000Z", kind: "live" }],
        ]),
        rates: new Map([["USD", { currency: "USD", perEur: "1.1", date: "2026-12-03", fetchedAt: "2026-12-04T09:00:00.000Z" }]]),
      },
      now: NOW,
    }).get("US0000000001")!;
    // 100 / 1,1 = 90,909090909090…
    expect(live.priceEur).toBe("90.9090909091");
    expect(live.prevCloseEur).toBe("90");
    expect(DECIMAL_RE.test(live.priceEur)).toBe(true);
  });
});
