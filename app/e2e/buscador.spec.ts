/**
 * Buscador de mercado con el transporte simulado: búsqueda con espera (escribir no es buscar), resultados
 * agrupados y como texto, ficha con gráfica, seguir, apuntar una compra y crear un plan de un valor que aún no
 * tienes. Solo sale lo escrito en el buscador y símbolos.
 */
import { expect, test, type Page } from "@playwright/test";
import { axe, goTab, noHorizontalOverflow, watchErrors } from "./helpers";
import { calls, enable, start } from "./market-fake";

async function openSearch(page: Page) {
  await goTab(page, "cartera");
  await page.getByTestId("market-open").click();
  return page.getByRole("dialog", { name: "Buscar en el mercado" });
}

/**
 * Todas las peticiones de la sesión, una a una: solo lo escrito en el buscador (ya limpio), símbolos, ISIN,
 * monedas y ventanas de fechas que acaban hoy. Nada de lo que apuntas (importes, precios, fechas de compra).
 */
async function onlyAllowed(page: Page, typed: string[]) {
  const CODE = /^[A-Z0-9][A-Z0-9-]{0,14}\.[A-Z]{1,10}$/;
  const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
  const list = await calls(page);
  expect(list.length).toBeGreaterThan(0);
  for (const c of list) {
    const a = c.args as Record<string, unknown>;
    const keys = Object.keys(a).sort().join(",");
    switch (c.endpoint) {
      case "eodhd.search":
        expect(keys).toBe("limit,query");
        expect(typed.includes(String(a.query)) || ISIN.test(String(a.query)), String(a.query)).toBe(true);
        break;
      case "eodhd.realtime":
        expect(keys).toBe("codes");
        expect((a.codes as string[]).every((x) => CODE.test(x))).toBe(true);
        break;
      case "eodhd.eod":
        expect(keys).toBe("code,from,to");
        expect(CODE.test(String(a.code)) && a.to === "2026-06-01").toBe(true);
        break;
      case "eodhd.intraday":
        expect(keys).toBe("code,from,to");
        expect(CODE.test(String(a.code))).toBe(true);
        break;
      case "ecb.fx":
        expect(["currencies", "currencies,last"]).toContain(keys);
        expect((a.currencies as string[]).every((x) => /^[A-Z]{3}$/.test(x))).toBe(true);
        break;
      default:
        throw new Error(`Petición no prevista: ${c.endpoint}`);
    }
  }
}

async function openNvidia(page: Page) {
  const sheet = await openSearch(page);
  await sheet.getByTestId("market-query").pressSequentially("nvidia", { delay: 40 });
  await sheet.getByTestId("market-result").filter({ hasText: "NVIDIA Corporation" }).click();
  const asset = page.getByRole("dialog", { name: "NVIDIA Corporation" });
  await expect(asset.getByTestId("asset-price")).toContainText("141,50 €");
  return asset;
}

test.describe("buscador de mercado", () => {
  test("escribir no es buscar: una petición al parar, con lo escrito; repetirla no gasta", async ({ page }) => {
    const errors = watchErrors(page);
    await start(page);
    await enable(page);
    const sheet = await openSearch(page);
    await sheet.getByTestId("market-query").pressSequentially("nvidia", { delay: 60 });
    await expect(sheet.getByTestId("market-result")).toHaveCount(1); // NVIDIA una vez, aunque cotice en tres bolsas
    await expect(sheet.getByTestId("market-result")).toContainText("NVD.F en Fráncfort, en EUR");
    const searches = (await calls(page)).filter((c) => c.endpoint === "eodhd.search" && c.args.query !== "US0000000001" && c.args.query !== "US0000000002");
    expect(searches).toEqual([{ endpoint: "eodhd.search", args: { query: "nvidia", limit: 20 } }]);

    await sheet.getByTestId("market-query").fill("");
    await sheet.getByTestId("market-query").fill("NVIDIA");
    await expect(sheet.getByTestId("market-result")).toHaveCount(1);
    expect((await calls(page)).filter((c) => c.endpoint === "eodhd.search" && String(c.args.query).toLowerCase() === "nvidia")).toHaveLength(1);

    // Lo que no se puede enviar se quita antes de buscar
    await sheet.getByTestId("market-query").fill("<s&p 500>");
    await expect(sheet.getByTestId("market-result")).toContainText("S&P 500 Index");
    await expect(sheet.getByTestId("market-result")).toContainText("Índice");
    expect((await calls(page)).filter((c) => c.endpoint === "eodhd.search").map((c) => c.args.query)).toContain("s&p 500");
    expect(errors).toEqual([]);
  });

  test("nombres del proveedor como texto, nunca como HTML", async ({ page }) => {
    const errors = watchErrors(page);
    await start(page);
    await enable(page);
    const sheet = await openSearch(page);
    await sheet.getByTestId("market-query").fill("malicioso");
    await expect(sheet.getByTestId("market-result")).toContainText('<img src=x onerror="window.__xss=1">Evil');
    await expect(sheet.locator("img")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(errors).toEqual([]);
  });

  test("ficha: precio, gráfica de 1S a Máx. con una sola petición, y la del día según el plan", async ({ page }) => {
    await start(page);
    await enable(page);
    const asset = await openNvidia(page);
    await expect(asset.getByTestId("asset-change")).toContainText("+1,07");
    await expect(asset.getByTestId("price-chart")).toBeVisible();
    for (const r of ["1S", "1A", "MAX", "1M"]) {
      await asset.getByTestId(`range-${r}`).click();
      await expect(asset.getByTestId("price-chart")).toBeVisible();
    }
    const eod = (await calls(page)).filter((c) => c.endpoint === "eodhd.eod");
    expect(eod).toEqual([{ endpoint: "eodhd.eod", args: { code: "NVD.F", from: "1996-06-08", to: "2026-06-01" } }]);
    // Con el teclado se recorren los precios
    await asset.getByTestId("price-chart").focus();
    await page.keyboard.press("End");
    await expect(asset.locator("[aria-live=polite]")).toContainText("€");
    // 1D: el plan simulado no tiene intradía
    await asset.getByTestId("range-1D").click();
    await expect(asset.getByTestId("chart-error")).toContainText("necesita un plan de EODHD con datos intradía");
    await expect(asset.getByTestId("price-chart")).toHaveCount(0);
    await onlyAllowed(page, ["nvidia"]);
  });

  test("seguir: aparece en Cartera con su precio y su variación del día", async ({ page }) => {
    await start(page);
    await enable(page);
    const asset = await openNvidia(page);
    await asset.getByTestId("asset-watch").click();
    await expect(asset.getByTestId("asset-watch")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    const row = page.getByTestId("watch-row").filter({ hasText: "NVIDIA Corporation" });
    await expect(row).toContainText("141,50 €");
    await expect(row).toContainText("+1,07");
    await onlyAllowed(page, ["nvidia"]);
  });

  test("apuntar una compra: se ve ya en Cartera como estimada y se puede quitar", async ({ page }) => {
    await start(page);
    await enable(page);
    const asset = await openNvidia(page);
    await asset.getByTestId("asset-buy").click();
    const buy = page.getByRole("dialog", { name: /Apuntar una compra/ });
    await expect(buy.getByTestId("buy-price")).toHaveValue("141,5");
    await buy.getByTestId("buy-date").fill("2026-05-20");
    await buy.getByTestId("buy-amount").fill("123,45");
    await buy.getByTestId("buy-price").fill("137,77");
    await expect(buy.getByTestId("buy-preview")).toContainText("Son 0,896059 acciones");
    await buy.getByTestId("buy-save").click();
    await expect(buy).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    const pos = page.getByTestId("position").filter({ hasText: "NVIDIA" });
    await expect(pos.getByTestId("position-estimated")).toContainText("Incluye 1 compra estimada");
    // Lo que apuntas se queda en el móvil: ni el importe, ni el precio, ni la fecha de la compra
    await onlyAllowed(page, ["nvidia"]);
    expect(JSON.stringify(await calls(page))).not.toMatch(/123[.,]45|137[.,]77|0[.,]896059|2026-05-20/);

    await goTab(page, "movimientos");
    await page.getByLabel("Elegir mes").selectOption({ label: "Mayo de 2026" });
    await page.getByTestId("tx-row").filter({ hasText: "Compra apuntada (estimada): NVIDIA" }).click();
    await page.getByTestId("tx-remove-estimate").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByTestId("tx-row").filter({ hasText: "Compra apuntada (estimada)" })).toHaveCount(0);
  });

  test("crear un plan de un valor que aún no tienes: apunta la compra de hoy con el precio en bolsa", async ({ page }) => {
    await start(page);
    await enable(page);
    const asset = await openNvidia(page);
    await asset.getByTestId("asset-plan").click();
    const sheet = page.getByRole("dialog", { name: "Nuevo plan de inversión" });
    await expect(sheet.getByTestId("plan-asset")).toHaveValue("US67066G1040");
    await sheet.getByTestId("plan-amount").fill("50");
    await sheet.getByTestId("plan-save").click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("plan").filter({ hasText: "NVIDIA Corporation" })).toContainText("50,00 € el día 1 de cada mes");
    await expect(page.getByTestId("position").filter({ hasText: "NVIDIA" }).getByTestId("position-estimated")).toContainText("Incluye 1 compra estimada");
    // El precio de esa compra sale de los símbolos y de ventanas que acaban hoy: el importe del plan no sale
    await onlyAllowed(page, ["nvidia"]);
    expect(JSON.stringify(await calls(page))).not.toMatch(/"50"|50[.,]00|"amount"/);
  });

  test("con las cotizaciones apagadas, el buscador lo explica y no se pide nada", async ({ page }) => {
    await start(page, { hasKey: true });
    await goTab(page, "cartera");
    await expect(page.getByTestId("market-section")).toContainText("Necesita las cotizaciones en línea");
    await expect(page.getByTestId("market-open")).toHaveCount(0);
    expect(await calls(page)).toEqual([]);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`accesibilidad del buscador y la ficha (${scheme}) y sin desbordes a 320 px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await start(page);
      await enable(page);
      const sheet = await openSearch(page);
      await sheet.getByTestId("market-query").fill("nvidia");
      await expect(sheet.getByTestId("market-result")).toHaveCount(1);
      expect(await axe(page), "buscador").toEqual([]);
      await sheet.getByTestId("market-result").click();
      const asset = page.getByRole("dialog", { name: "NVIDIA Corporation" });
      await expect(asset.getByTestId("price-chart")).toBeVisible();
      expect(await axe(page), "ficha").toEqual([]);
      await page.setViewportSize({ width: 320, height: 700 });
      await noHorizontalOverflow(page);
    });
  }
});
