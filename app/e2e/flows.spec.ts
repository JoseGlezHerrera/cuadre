import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { closeSheet, fixDate, goTab, importFile, noHorizontalOverflow, SAMPLE_CSV, watchErrors } from "./helpers";

test.describe("flujos principales", () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = watchErrors(page);
    await fixDate(page);
    await page.goto("./");
  });
  test.afterEach(() => expect(errors).toEqual([]));

  test("primera vez: bienvenida, importar CSV, informe y cuentas propias", async ({ page }) => {
    await expect(page.getByText("¿Te cuadran las cuentas?")).toBeVisible();
    await importFile(page, SAMPLE_CSV);
    const report = page.getByRole("dialog");
    await expect(report).toContainText("16 movimientos nuevos");
    await expect(report).toContainText("del 2 ene 2026 al 10 may 2026");
    await closeSheet(page);

    const ask = page.getByTestId("ask-accounts");
    await expect(ask).toBeVisible();
    await ask.getByRole("switch", { name: "ANA EJEMPLO es mía" }).check();
    await ask.getByRole("button", { name: "Listo" }).click();
    await expect(ask).toHaveCount(0);

    await page.getByTestId("month-select").selectOption("2026-01");
    const hero = page.locator(".hero");
    await expect(hero).toContainText("Te ha faltado");
    await expect(hero).toContainText("4,05"); // ingresos: interés neto de retención
    await expect(hero).toContainText("98,49"); // gastos con la devolución descontada
    await expect(hero).toContainText("101,00"); // invertido
    await noHorizontalOverflow(page);

    // Reimportar el mismo archivo no duplica nada
    await importFile(page, SAMPLE_CSV);
    await expect(page.getByRole("dialog")).toContainText("No había movimientos nuevos");
    await expect(page.getByTestId("import-report")).toContainText("16");
  });

  test("movimientos: cambiar categoría a todo el comercio y deshacer", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    await goTab(page, "movimientos");
    await page.getByTestId("month-select").selectOption("2026-01");
    const netflix = page.getByTestId("tx-row").filter({ hasText: "NETFLIX.COM" });
    await expect(netflix).toContainText("Suscripciones y digital");
    await netflix.click();
    await page.getByTestId("category-select").selectOption("Ocio");
    await page.getByTestId("save-category").click();
    await expect(page.getByRole("status").filter({ hasText: "Categoría cambiada en 2 movimientos" })).toBeVisible();
    await expect(netflix).toContainText("Ocio");
    await page.getByRole("button", { name: "Deshacer" }).click();
    await expect(page.getByText("Cambio deshecho")).toBeVisible();
    await expect(netflix).toContainText("Suscripciones y digital");

    // Buscar y filtrar
    await page.getByPlaceholder("Buscar comercio o categoría").fill("mercadona");
    await expect(page.getByTestId("tx-row")).toHaveCount(1);
    await page.getByPlaceholder("Buscar comercio o categoría").fill("zzzz");
    await expect(page.getByText("No hay movimientos que mostrar")).toBeVisible();
    await page.getByRole("button", { name: "Quitar filtros" }).click();
    await expect(page.getByTestId("tx-row").first()).toBeVisible();
  });

  test("cartera: precios, simulador con comisión e IRPF, vender todo y pérdidas que compensan", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    await goTab(page, "cartera");
    await page.getByTestId("price-US0000000001").fill("40");
    await page.getByTestId("position").filter({ hasText: "ACME" }).getByRole("button", { name: "Guardar" }).click();
    await page.getByTestId("price-US0000000002").fill("50");
    await page.getByTestId("position").filter({ hasText: "NUEVA" }).getByRole("button", { name: "Guardar" }).click();

    const all = page.getByTestId("sell-all");
    await expect(all).toContainText("298,00"); // 199 + 99 tras 1 € de comisión por venta
    await expect(all).toContainText("8,58"); // IRPF marginal sobre lo ya realizado en 2026
    await expect(all).toContainText("36,60");
    await expect(page.getByText("Pérdidas que compensan")).toBeVisible();
    await expect(page.getByText("NUEVA SA").first()).toBeVisible();

    await page.getByTestId("simulate-US0000000001").click();
    const sheet = page.getByRole("dialog");
    await expect(page.getByTestId("sell-price")).toHaveValue("40");
    await expect(page.getByTestId("sell-result")).toContainText("199,00");
    await expect(page.getByTestId("sell-result")).toContainText("79,79");
    await page.getByTestId("sell-target").fill("79,79");
    await sheet.getByRole("button", { name: "Calcular" }).click();
    await expect(page.getByTestId("sell-target-result")).toContainText("40,00");
    await page.getByTestId("sell-shares").fill("6");
    await expect(sheet.getByRole("alert")).toContainText("Solo tienes 5 acciones");
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  });

  test("renta: cuota estimada del ahorro", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    await goTab(page, "renta");
    const est = page.getByTestId("tax-estimate");
    await expect(est).toContainText("A pagar por el ahorro en la Renta de 2026");
    await expect(est).toContainText("252,50");
    await expect(est).toContainText("47,98");
    await expect(est).toContainText("47,03");
    await expect(page.getByText("ACME").first()).toBeVisible();
  });

  test("ajustes: comisión, copia de seguridad, borrar todo, restaurar, privacidad y licencias", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    await goTab(page, "ajustes");

    await page.getByTestId("fee-input").fill("abc");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Comisión no válida" })).toBeVisible();
    await page.getByTestId("fee-input").fill("2");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("Comisión guardada")).toBeVisible();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: /Exportar copia de seguridad/ }).click();
    const file = await (await download).path();
    const backup = JSON.parse(readFileSync(file!, "utf8"));
    expect(backup.version).toBe(2); // v2: modelo multibanco (las copias v1 se siguen pudiendo restaurar)
    expect(backup.settings.importProfiles).toEqual([]);
    expect(backup.transactions).toHaveLength(16);
    expect(backup.settings.sellFee).toBe("2");

    await page.getByTestId("wipe").click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByText("¿Te cuadran las cuentas?")).toBeVisible();

    await goTab(page, "ajustes");
    await page.getByTestId("backup-input").setInputFiles(file!);
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByText("Copia restaurada: 16 movimientos")).toBeVisible();

    await page.getByTestId("open-privacy").click();
    await expect(page.getByRole("dialog")).toContainText("no recoge, no envía y no comparte");
    await closeSheet(page);
    await page.getByRole("button", { name: "Licencias de código abierto" }).click();
    await expect(page.getByRole("dialog")).toContainText("@vue/runtime-core");
    await expect(page.getByRole("dialog")).toContainText("OFL-1.1");
  });

  test("los datos persisten tras recargar", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    await page.reload();
    await expect(page.locator(".hero")).toBeVisible();
    await goTab(page, "movimientos");
    await page.getByTestId("month-select").selectOption("2026-01");
    await expect(page.getByTestId("tx-row").filter({ hasText: "MERCADONA" })).toBeVisible();
  });

  test("datos de ejemplo: se cargan, se ven y se sustituyen al importar un CSV real", async ({ page }) => {
    await page.getByTestId("load-demo").click();
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    for (const tab of ["movimientos", "cartera", "renta", "ajustes", "resumen"] as const) {
      await goTab(page, tab);
      await noHorizontalOverflow(page);
    }
    await importFile(page, SAMPLE_CSV);
    await expect(page.getByRole("dialog")).toContainText("Se han quitado los datos de ejemplo");
    await closeSheet(page);
    await expect(page.getByTestId("demo-banner")).toHaveCount(0);
  });

  test("rutas: el hash abre la sección y uno inválido cae en Resumen", async ({ page }) => {
    await page.getByTestId("load-demo").click();
    await page.goto("./#/cartera");
    await expect(page.getByRole("heading", { level: 1, name: "Cartera" })).toBeVisible();
    await page.goto("./#/no-existe");
    await expect(page.getByRole("heading", { level: 1, name: "Resumen" })).toBeVisible();
    await page.goto("./#/%E0%A4%A");
    await expect(page.getByRole("heading", { level: 1, name: "Resumen" })).toBeVisible();
  });
});
