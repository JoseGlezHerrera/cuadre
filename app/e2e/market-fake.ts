/**
 * Transporte simulado de las cotizaciones para las pruebas E2E (window.__CUADRE_MARKET_FAKE__, que la app solo
 * mira en el servidor local de pruebas). Registra cada petición que la app pide al plugin.
 */
import { expect, type Page } from "@playwright/test";
import { SAMPLE_CSV, closeSheet, fixDate, goTab, importFile } from "./helpers";

export type Mode = "ok" | "quota" | "offline" | "garbage";
export interface Call {
  endpoint: string;
  args: Record<string, unknown>;
}

/** Lunes 1 de junio de 2026, 12:00 en Fráncfort (abierta) y 06:00 en Nueva York (cerrada). */
export const NOW = "2026-06-01T10:00:00Z";

export async function installFake(page: Page, opts: { hasKey?: boolean; mode?: Mode } = {}) {
  await page.addInitScript((o) => {
    const w = window as unknown as Record<string, unknown>;
    const calls: unknown[] = [];
    w.__marketCalls = calls;
    w.__marketMode = o.mode;
    w.__marketKey = o.hasKey;
    const ok = (b: unknown) => ({ status: 200, body: typeof b === "string" ? b : JSON.stringify(b) });
    const at = Math.floor(Date.parse("2026-06-01T09:40:00Z") / 1000);
    const fri = Math.floor(Date.parse("2026-05-29T20:00:00Z") / 1000);
    const search: Record<string, unknown[]> = {
      US0000000001: [
        { Code: "ACME", Exchange: "US", Name: "Acme Corp", Type: "Common Stock", Country: "USA", Currency: "USD", ISIN: "US0000000001" },
        { Code: "ACM", Exchange: "F", Name: "Acme Corp", Type: "Common Stock", Country: "Germany", Currency: "EUR", ISIN: "US0000000001" },
      ],
      US0000000002: [
        { Code: "NUEV", Exchange: "US", Name: 'Nueva <img src=x onerror="window.__xss=1">', Type: "Common Stock", Country: "USA", Currency: "USD", ISIN: "US0000000002" },
      ],
    };
    const prices: Record<string, [number, number, number]> = {
      "ACM.F": [40.5, 40, at],
      "ACME.US": [47, 46, fri],
      "NUEV.US": [61.25, 60, fri],
    };
    w.__CUADRE_MARKET_FAKE__ = {
      status: async () => ({ hasKey: w.__marketKey === true }),
      promptKey: async () => {
        w.__marketKey = true;
        return { saved: true, account: { apiRequests: 2, apiRequestsDate: "2026-06-01", dailyRateLimit: 100000, subscriptionMode: "paid" } };
      },
      clearKey: async () => {
        w.__marketKey = false;
      },
      request: async (r: { endpoint: string; args: Record<string, unknown> }) => {
        calls.push(JSON.parse(JSON.stringify(r)));
        const mode = w.__marketMode;
        if (mode === "offline") throw Object.assign(new Error("Sin conexión"), { code: "OFFLINE" });
        if (mode === "quota" && r.endpoint.startsWith("eodhd.") && r.endpoint !== "eodhd.user") return { status: 402, body: "" };
        switch (r.endpoint) {
          case "eodhd.user":
            return ok({ name: "Persona Ejemplo", email: "persona@example.com", apiRequests: 2, apiRequestsDate: "2026-06-01", dailyRateLimit: 100000, subscriptionMode: "paid" });
          case "eodhd.search":
            return ok(search[String(r.args.query)] ?? []);
          case "eodhd.realtime":
            return ok(
              (r.args.codes as string[])
                .filter((c) => prices[c])
                .map((code) => ({
                  code,
                  timestamp: prices[code][2],
                  close: mode === "garbage" ? "<script>window.__xss=1</script>" : prices[code][0],
                  previousClose: prices[code][1],
                })),
            );
          case "ecb.fx":
            return ok(
              r.args.last
                ? "CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE\nUSD,EUR,2026-03-02,1.10\nUSD,EUR,2026-04-02,1.15\nUSD,EUR,2026-05-04,1.20\nUSD,EUR,2026-05-29,1.25"
                : "CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE\nUSD,EUR,2026-05-29,1.25",
            );
          case "eodhd.eod":
            // Cierres diarios: 25 € en Fráncfort, 50 $ en EE. UU., algunos días de marzo a mayo
            return ok(
              ["2026-03-02", "2026-04-02", "2026-05-04", "2026-05-29"].map((date) => ({
                date,
                close: String(r.args.code).endsWith(".F") ? 25 : 50,
                adjusted_close: 1,
                volume: 100,
              })),
            );
          default:
            return { status: 404, body: "" };
        }
      },
    };
  }, { hasKey: opts.hasKey ?? false, mode: opts.mode ?? "ok" });
}

export const calls = (page: Page) => page.evaluate(() => (window as unknown as { __marketCalls: Call[] }).__marketCalls);
export const setMode = (page: Page, mode: Mode) => page.evaluate((m) => ((window as unknown as Record<string, unknown>).__marketMode = m), mode);

export async function start(page: Page, opts: { hasKey?: boolean; mode?: Mode } = {}) {
  await fixDate(page, NOW);
  await installFake(page, opts);
  await page.goto("./");
  await importFile(page, SAMPLE_CSV);
  await closeSheet(page);
}

/** Ajustes → interruptor → hoja de qué se envía → Activar (y la clave, si falta, en el cuadro nativo). */
export async function enable(page: Page) {
  await goTab(page, "ajustes");
  await page.getByTestId("market-switch").click();
  const sheet = page.getByRole("dialog", { name: "Cotizaciones en línea" });
  await expect(sheet.getByTestId("market-sent")).toContainText("ISIN");
  await sheet.getByTestId("market-accept").click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("market-switch")).toBeChecked();
}
