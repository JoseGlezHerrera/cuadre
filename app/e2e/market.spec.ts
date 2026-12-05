/**
 * Cotizaciones en línea con el transporte simulado (window.__CUADRE_MARKET_FAKE__, solo en el servidor local
 * de pruebas). Nada sale a internet: se registra cada petición que la app pide al plugin y se comprueba
 * exactamente qué contiene.
 */
import { expect, test, type Page } from "@playwright/test";
import { SAMPLE_CSV, axe, closeSheet, fixDate, goTab, importFile, noHorizontalOverflow, watchErrors } from "./helpers";

type Mode = "ok" | "quota" | "offline" | "garbage";
interface Call {
  endpoint: string;
  args: Record<string, unknown>;
}

/** Lunes 1 de junio de 2026, 12:00 en Fráncfort (abierta) y 06:00 en Nueva York (cerrada). */
const NOW = "2026-06-01T10:00:00Z";

async function installFake(page: Page, opts: { hasKey?: boolean; mode?: Mode } = {}) {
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
            return ok("CURRENCY,CURRENCY_DENOM,TIME_PERIOD,OBS_VALUE\nUSD,EUR,2026-05-29,1.25");
          default:
            return { status: 404, body: "" };
        }
      },
    };
  }, { hasKey: opts.hasKey ?? false, mode: opts.mode ?? "ok" });
}

const calls = (page: Page) => page.evaluate(() => (window as unknown as { __marketCalls: Call[] }).__marketCalls);
const setMode = (page: Page, mode: Mode) => page.evaluate((m) => ((window as unknown as Record<string, unknown>).__marketMode = m), mode);

async function start(page: Page, opts: { hasKey?: boolean; mode?: Mode } = {}) {
  await fixDate(page, NOW);
  await installFake(page, opts);
  await page.goto("./");
  await importFile(page, SAMPLE_CSV);
  await closeSheet(page);
}

/** Ajustes → interruptor → hoja de qué se envía → Activar (y la clave, si falta, en el cuadro nativo). */
async function enable(page: Page) {
  await goTab(page, "ajustes");
  await page.getByTestId("market-switch").click();
  const sheet = page.getByRole("dialog", { name: "Cotizaciones en línea" });
  await expect(sheet.getByTestId("market-sent")).toContainText("ISIN");
  await sheet.getByTestId("market-accept").click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId("market-switch")).toBeChecked();
}

test.describe("cotizaciones en línea", () => {
  test("apagadas por defecto: cero peticiones, precios a mano como siempre", async ({ page }) => {
    const errors = watchErrors(page);
    await start(page, { hasKey: true });
    await goTab(page, "cartera");
    await expect(page.getByTestId("price-US0000000001")).toBeVisible();
    await expect(page.getByTestId("live-status")).toHaveCount(0);
    await expect(page.getByTestId("market-offer")).toBeVisible();
    await goTab(page, "ajustes");
    await expect(page.getByTestId("market-switch")).not.toBeChecked();
    await page.reload();
    await goTab(page, "cartera");
    await page.waitForTimeout(300);
    expect(await calls(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("activar: qué se envía, clave y cartera en vivo; solo salen ISIN, símbolos y monedas", async ({ page }) => {
    const errors = watchErrors(page);
    await start(page);
    await enable(page);
    await expect(page.getByTestId("market-key-state")).toContainText("Guardada");
    await goTab(page, "cartera");

    const acme = page.getByTestId("position").filter({ hasText: "ACME" });
    const nueva = page.getByTestId("position").filter({ hasText: "NUEVA" });
    await expect(acme.getByTestId("position-quote")).toContainText("En bolsa");
    // 5 acciones × 40,50 € (Fráncfort, en euros) y 2 × 61,25 $ / 1,25 = 49 €
    await expect(acme).toContainText("202,50");
    await expect(nueva).toContainText("98,00");
    await expect(nueva.getByTestId("position-quote")).toContainText("Mercado cerrado");
    await expect(nueva.getByTestId("position-quote")).toContainText("61,25 $ al cambio: 1 € = 1,25 $ (BCE, vie, 29 may)");
    await expect(page.locator(".summary")).toContainText("300,50");
    // Hoy solo se ha movido Fráncfort: 5 × (40,50 − 40) = +2,50 € (+1,25 %)
    await expect(page.getByTestId("day-change")).toContainText("+2,50");
    await expect(page.getByTestId("day-change")).toContainText("1,25");
    await expect(page.getByTestId("live-status")).toContainText("15–20 min de retraso");
    await expect(acme.getByTestId("price-US0000000001")).toHaveCount(0); // con precio automático no se pide a mano

    // Exactamente estas peticiones: el ISIN de cada valor, los símbolos y la moneda. Nada más (la cuota llegó
    // al comprobar la clave, en el plugin, y no se vuelve a pedir en una hora).
    expect(await calls(page)).toEqual([
      { endpoint: "eodhd.search", args: { query: "US0000000001", limit: 50 } },
      { endpoint: "eodhd.search", args: { query: "US0000000002", limit: 50 } },
      { endpoint: "eodhd.realtime", args: { codes: ["ACM.F", "NUEV.US"] } },
      { endpoint: "ecb.fx", args: { currencies: ["USD"] } },
    ]);

    // «Actualizar» al minuto pide solo precios (ya sabe dónde cotiza cada uno), y solo de lo que puede haber
    // cambiado: Nueva York está cerrada y su último cierre ya está guardado
    await page.clock.setFixedTime(new Date("2026-06-01T10:02:00Z"));
    await page.getByTestId("market-refresh").click();
    await expect(page.getByText("Precios actualizados")).toBeVisible();
    expect((await calls(page)).slice(4)).toEqual([{ endpoint: "eodhd.realtime", args: { codes: ["ACM.F"] } }]);

    // La simulación de venta parte del precio automático
    await page.getByTestId("simulate-US0000000001").click();
    await expect(page.getByTestId("sell-price")).toHaveValue("40,5");
    await expect(page.getByTestId("sell-live-note")).toContainText("Precio automático");
    await page.keyboard.press("Escape");
    expect(errors).toEqual([]);
  });

  test("apagarlas: cero peticiones desde ese momento, también al reabrir la app", async ({ page }) => {
    await start(page);
    await enable(page);
    await expect(page.getByTestId("market-usage")).toContainText("Última actualización");
    const before = (await calls(page)).length;
    expect(before).toBeGreaterThan(0);
    await page.getByTestId("market-switch").click();
    await expect(page.getByTestId("market-switch")).not.toBeChecked();
    await goTab(page, "cartera");
    await expect(page.getByTestId("market-refresh")).toHaveCount(0);
    await expect(page.getByTestId("price-US0000000001")).toBeVisible();
    await page.reload();
    await goTab(page, "cartera");
    await page.waitForTimeout(300);
    expect(await calls(page)).toEqual([]); // la recarga reinicia el registro: ni una petición nueva
  });

  test("sin cuota (402) o sin conexión: se explica y la cartera sigue con el precio de tu última operación", async ({ page }) => {
    const errors = watchErrors(page);
    await start(page, { mode: "quota" });
    await enable(page);
    await goTab(page, "cartera");
    await expect(page.getByTestId("market-error")).toContainText("Se han acabado las peticiones de hoy");
    await expect(page.getByTestId("market-fallback")).toContainText("ACME");
    await expect(page.getByTestId("market-fallback")).toContainText("NUEVA SA");
    // Precio de la última operación: 5 × 30 € y 2 × 75,659514 €; nunca uno inventado
    await expect(page.getByTestId("position").filter({ hasText: "ACME" })).toContainText("150,00");
    await expect(page.getByTestId("position").filter({ hasText: "NUEVA" })).toContainText("151,32");
    // Con la cuota agotada, «Actualizar» no gasta nada hasta medianoche (GMT)
    const n = (await calls(page)).length;
    await page.getByTestId("market-refresh").click();
    await expect(page.getByText("Se han acabado las peticiones de hoy").last()).toBeVisible();
    expect((await calls(page)).length).toBe(n);

    await page.clock.setFixedTime(new Date("2026-06-02T08:00:00Z"));
    await setMode(page, "offline");
    await page.getByTestId("market-refresh").click();
    await expect(page.getByTestId("market-error")).toContainText("Sin conexión");
    expect(errors).toEqual([]);
  });

  test("XSS: el nombre que da el proveedor se ve como texto", async ({ page }) => {
    const errors = watchErrors(page);
    await start(page);
    await enable(page);
    await goTab(page, "cartera");
    await page.getByTestId("instrument-US0000000002").click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByTestId("instrument-option")).toContainText('Nueva <img src=x onerror="window.__xss=1">');
    await expect(sheet.locator("img")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(errors).toEqual([]);
  });

  test("precios basura o con HTML: se descartan y se usa el de tu última operación, avisando", async ({ page }) => {
    const errors = watchErrors(page);
    await start(page, { mode: "garbage" });
    await enable(page);
    await goTab(page, "cartera");
    await expect(page.getByTestId("market-fallback")).toContainText("ACME");
    await expect(page.getByTestId("position").filter({ hasText: "ACME" })).toContainText("150,00");
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(errors).toEqual([]);
  });

  test("elegir la cotización a mano o dejar un valor sin precio automático", async ({ page }) => {
    // Sin animaciones: axe mide el contraste con la hoja ya abierta, no a mitad de la transición
    await page.emulateMedia({ reducedMotion: "reduce" });
    await start(page);
    await enable(page);
    await goTab(page, "cartera");
    await page.getByTestId("instrument-US0000000001").click();
    let sheet = page.getByRole("dialog");
    await expect(sheet.getByTestId("instrument-save")).toBeVisible();
    expect(await axe(page), "hoja de cotización").toEqual([]);
    await sheet.getByText("ACME.US, EE. UU.").click();
    await sheet.getByTestId("instrument-save").click();
    // 47 $ / 1,25 = 37,60 € × 5 acciones
    await expect(page.getByTestId("position").filter({ hasText: "ACME" })).toContainText("188,00");

    await page.getByTestId("instrument-US0000000002").click();
    sheet = page.getByRole("dialog");
    await sheet.getByTestId("instrument-off").check();
    await sheet.getByTestId("instrument-save").click();
    await expect(page.getByTestId("market-fallback")).toContainText("NUEVA SA");
    const before = (await calls(page)).length;
    await page.clock.setFixedTime(new Date("2026-06-01T10:05:00Z"));
    await page.getByTestId("market-refresh").click();
    await expect(page.getByText(/Precios actualizados|Ya tenías/)).toBeVisible();
    const after = (await calls(page)).slice(before);
    expect(after.every((c) => !JSON.stringify(c).includes("NUEV"))).toBe(true);

    // Un símbolo escrito a mano se valida antes de guardarlo
    await page.getByTestId("instrument-US0000000002").click();
    sheet = page.getByRole("dialog");
    await sheet.getByText("Otro símbolo").click();
    await sheet.getByTestId("instrument-code").fill("NUEV.US?api_token=1");
    await sheet.getByTestId("instrument-save").click();
    await expect(sheet.getByRole("alert")).toContainText("NVDA.US");
  });

  test("«Borrar todos los datos» quita también la clave y los precios guardados", async ({ page }) => {
    await start(page);
    await enable(page);
    await page.getByTestId("wipe").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByText("Datos borrados")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __marketKey: boolean }).__marketKey)).toBe(false);
    await goTab(page, "ajustes");
    await expect(page.getByTestId("market-switch")).not.toBeChecked();
    await expect(page.getByTestId("market-key-state")).toContainText("Sin clave");
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`accesibilidad con cotizaciones (${scheme}) y sin desbordes a 320 px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await start(page);
      await goTab(page, "ajustes");
      await page.getByTestId("market-switch").click();
      expect(await axe(page), "qué se envía").toEqual([]);
      await page.getByTestId("market-accept").click();
      expect(await axe(page), "ajustes").toEqual([]);
      await goTab(page, "cartera");
      await expect(page.getByTestId("position-quote").first()).toBeVisible();
      expect(await axe(page), "cartera en vivo").toEqual([]);
      await page.setViewportSize({ width: 320, height: 700 });
      await noHorizontalOverflow(page);
    });
  }
});

test("en la web publicada no hay cotizaciones: ni plugin ni simulado", async ({ page }) => {
  const errors = watchErrors(page);
  await fixDate(page, NOW);
  await page.goto("./");
  await page.getByTestId("load-demo").click();
  await goTab(page, "ajustes");
  await expect(page.getByTestId("market-unsupported")).toContainText("Solo en la app de Android");
  await expect(page.getByTestId("market-switch")).toHaveCount(0);
  expect(errors).toEqual([]);
});
