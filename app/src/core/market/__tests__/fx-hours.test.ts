import { describe, expect, it } from "vitest";
import { addDaysIso, daysBetweenIso, localParts, zonedToUtc } from "../dates";
import { fetchRates, fxCurrencyOf, parseEcbCsv, toEur } from "../ecb";
import { marketPhase, timezoneOf } from "../hours";
import { MarketError, type FxRate } from "../types";

const NOW = new Date("2026-12-04T15:00:00Z");

describe("BCE: tipos de cambio", () => {
  const csv = [
    "KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,TITLE_COMPL",
    'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-03,1.1531,"ECB reference exchange rate, US dollar/Euro, 2:15 pm (C.E.T.)"',
    'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-04,1.1549,"ECB reference exchange rate, US dollar/Euro, 2:15 pm (C.E.T.)"',
    "EXR.D.GBP.EUR.SP00.A,D,GBP,EUR,SP00,A,2026-12-04,0.8712,x",
  ].join("\r\n");

  it("lee las columnas por nombre y se queda con el último día de cada moneda", () => {
    const r = parseEcbCsv(csv, ["USD", "GBP"], NOW);
    expect(r.get("USD")).toMatchObject({ perEur: "1.1549", date: "2026-12-04" });
    expect(r.get("GBP")).toMatchObject({ perEur: "0.8712" });
  });

  it("columnas en otro orden también", () => {
    const other = "OBS_VALUE,TIME_PERIOD,CURRENCY_DENOM,CURRENCY\n1.5,2026-12-04,EUR,CHF";
    expect(parseEcbCsv(other, ["CHF"], NOW).get("CHF")?.perEur).toBe("1.5");
  });

  it("filas basura, monedas no pedidas, otra base, valores absurdos o HTML: fuera", () => {
    const evil = [
      "CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE",
      "USD,USD,2026-12-04,1",
      "USD,EUR,2026-12-04,-1",
      "USD,EUR,2026-12-04,NaN",
      "USD,EUR,2026-12-04,<script>",
      "USD,EUR,ayer,1.1",
      "USD,EUR,2026-12-04,99999999999",
      "JPY,EUR,2026-12-04,160",
    ].join("\n");
    expect(parseEcbCsv(evil, ["USD"], NOW).size).toBe(0);
    expect(() => parseEcbCsv("<html>Service unavailable</html>", ["USD"], NOW)).toThrow(MarketError);
    expect(() => parseEcbCsv('"sin cerrar', ["USD"], NOW)).toThrow(MarketError);
  });

  it("convierte con decimales exactos y dice qué cambio usó; sin cambio, no inventa", () => {
    const rates = new Map<string, FxRate>([
      ["USD", { currency: "USD", perEur: "1.25", date: "2026-12-04", fetchedAt: NOW.toISOString() }],
      ["GBP", { currency: "GBP", perEur: "0.8", date: "2026-12-04", fetchedAt: NOW.toISOString() }],
    ]);
    expect(toEur("100", "USD", rates)?.eur.toFixed()).toBe("80");
    expect(toEur("100", "USD", rates)?.rate?.date).toBe("2026-12-04");
    expect(toEur("1000", "GBX", rates)?.eur.toFixed()).toBe("12.5");
    expect(toEur("0.1", "EUR", rates)?.eur.plus("0.2").toFixed()).toBe("0.3");
    expect(toEur("100", "CHF", rates)).toBeNull();
    expect(toEur("100", "XYZ", rates)).toBeNull();
    expect(fxCurrencyOf("GBX")).toBe("GBP");
    expect(fxCurrencyOf("EUR")).toBeNull();
  });

  it("solo pide monedas que publica el BCE, ordenadas y sin repetir", async () => {
    const seen: unknown[] = [];
    const r = await fetchRates(
      { request: async (req) => (seen.push(req), { status: 200, body: csv }) },
      ["USD", "GBP", "USD", "XYZ", "EUR"],
      NOW,
    );
    expect(seen).toEqual([{ endpoint: "ecb.fx", currencies: ["GBP", "USD"] }]);
    expect(r.size).toBe(2);
    expect(await fetchRates({ request: async () => Promise.reject(new Error("no debería llamar")) }, ["EUR"], NOW)).toEqual(new Map());
    await expect(fetchRates({ request: async () => ({ status: 503, body: "" }) }, ["USD"], NOW)).rejects.toThrow(MarketError);
  });
});

describe("fechas y horario de las bolsas", () => {
  it("los días se cuentan en calendario: los cambios de hora no saltan ni repiten días", () => {
    expect(addDaysIso("2026-03-28", 1)).toBe("2026-03-29");
    expect(addDaysIso("2026-03-29", 1)).toBe("2026-03-30");
    expect(addDaysIso("2026-10-25", 1)).toBe("2026-10-26");
    expect(addDaysIso("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysIso("2028-02-28", 1)).toBe("2028-02-29");
    expect(daysBetweenIso("2026-03-01", "2026-04-01")).toBe(31);
  });

  it("hora de pared ↔ instante, también en semanas con distinto horario de verano a cada lado del Atlántico", () => {
    // 9 de marzo de 2026: EE. UU. ya está en horario de verano (UTC−4), Europa todavía no (UTC+1)
    expect(zonedToUtc("2026-03-09", 9, 30, "America/New_York").toISOString()).toBe("2026-03-09T13:30:00.000Z");
    expect(zonedToUtc("2026-03-09", 9, 0, "Europe/Berlin").toISOString()).toBe("2026-03-09T08:00:00.000Z");
    expect(zonedToUtc("2026-07-01", 9, 0, "Europe/Berlin").toISOString()).toBe("2026-07-01T07:00:00.000Z");
    expect(localParts(new Date("2026-10-25T00:30:00Z"), "Europe/Madrid")).toMatchObject({ iso: "2026-10-25", hh: 2, mm: 30 });
  });

  it("Nueva York: abierta de 9:30 a 16:00 de lunes a viernes; si no, último cierre", () => {
    const open = marketPhase("NVDA.US", new Date("2026-12-04T15:00:00Z")); // viernes 10:00 en NY
    expect(open.phase).toBe("open");
    expect(open.lastClose?.toISOString()).toBe("2026-12-03T21:00:00.000Z");
    const after = marketPhase("NVDA.US", new Date("2026-12-04T22:00:00Z")); // viernes 17:00 en NY
    expect(after.phase).toBe("closed");
    expect(after.lastClose?.toISOString()).toBe("2026-12-04T21:00:00.000Z");
    const weekend = marketPhase("NVDA.US", new Date("2026-12-06T12:00:00Z")); // domingo
    expect(weekend.phase).toBe("closed");
    expect(weekend.lastClose?.toISOString()).toBe("2026-12-04T21:00:00.000Z");
    const monday = marketPhase("NVDA.US", new Date("2026-12-07T13:00:00Z")); // lunes 8:00 en NY
    expect(monday.phase).toBe("closed");
    expect(monday.lastClose?.toISOString()).toBe("2026-12-04T21:00:00.000Z");
  });

  it("Xetra cierra a las 17:30 (Berlín) y Fráncfort a las 22:00; fondos sin horario; bolsas desconocidas, sin suponer", () => {
    expect(marketPhase("NVD.XETRA", new Date("2026-12-04T17:00:00Z")).phase).toBe("closed"); // 18:00 Berlín
    expect(marketPhase("NVD.F", new Date("2026-12-04T17:00:00Z")).phase).toBe("open");
    expect(marketPhase("IE00BYX5MX67.EUFUND", NOW).phase).toBe("nav");
    expect(marketPhase("X.ZZZ", NOW)).toEqual({ phase: "unknown", lastClose: null });
    expect(timezoneOf("NVD.F")).toBe("Europe/Berlin");
    expect(timezoneOf("X.EUFUND")).toBeNull();
  });
});
