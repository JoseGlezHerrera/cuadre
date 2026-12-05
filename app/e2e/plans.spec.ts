/**
 * Planes de inversión de punta a punta, con el transporte de cotizaciones simulado: recuperar las compras de
 * los días sin abrir la app, precio de ese día sin revelar las fechas, cuadre con el CSV del bróker y
 * pausar, editar y borrar sin tocar el histórico.
 */
import { expect, test, type Page } from "@playwright/test";
import { SAMPLE_CSV, axe, closeSheet, csv, csvRow, fixDate, goTab, importFile, memFile, noHorizontalOverflow, watchErrors } from "./helpers";
import { NOW, calls, enable, installFake, start } from "./market-fake";

const ACME = "US0000000001";

async function newPlan(page: Page, opts: { amount: string; day: number; start: string }) {
  await goTab(page, "cartera");
  await page.getByTestId("plan-new").click();
  const sheet = page.getByRole("dialog", { name: "Nuevo plan de inversión" });
  await sheet.getByTestId("plan-asset").selectOption(ACME);
  await sheet.getByTestId("plan-amount").fill(opts.amount);
  await sheet.getByTestId("plan-day").selectOption(String(opts.day));
  await sheet.getByTestId("plan-start").fill(opts.start);
  await sheet.getByTestId("plan-save").click();
  await expect(sheet).toHaveCount(0);
}

const plan = (page: Page) => page.getByTestId("plan");
const acme = (page: Page) => page.getByTestId("position").filter({ hasText: "ACME" });

test.describe("planes de inversión", () => {
  test("recupera lo que tocaba con el precio de cada día, sin enviar esas fechas, y cuadra con el CSV", async ({ page }) => {
    const errors = watchErrors(page);
    await start(page);
    await enable(page);
    await newPlan(page, { amount: "50", day: 2, start: "2026-03-01" });

    // 2 mar, 2 abr y 4 may (el 2 de mayo es sábado), a 25 €: 2 acciones cada una
    await expect(acme(page).getByTestId("position-estimated")).toContainText("Incluye 3 compras estimadas");
    await expect(plan(page)).toContainText("Activo");
    await expect(plan(page)).toContainText("50,00 € el día 2 de cada mes");
    await expect(plan(page).getByTestId("plan-next")).toContainText("mar, 2 jun");
    // 5 acciones del CSV + 6 estimadas, a 40,50 € en Fráncfort
    await expect(acme(page)).toContainText("445,50");

    // Para el precio de esos días se piden cierres de una ventana que acaba hoy: ni una fecha de tus compras
    const eod = (await calls(page)).filter((c) => c.endpoint === "eodhd.eod");
    expect(eod).toEqual([{ endpoint: "eodhd.eod", args: { code: "ACM.F", from: "2025-05-27", to: "2026-06-01" } }]);
    expect(JSON.stringify(await calls(page))).not.toMatch(/2026-03-02|2026-04-02|2026-05-04|"50"|-50/);

    await goTab(page, "movimientos");
    await expect(page.getByTestId("tx-row").filter({ hasText: "Plan de inversión (estimada): ACME" }).first()).toBeVisible();

    // CSV del bróker de abril a mayo: la compra de abril está (sustituye a la estimada); la de mayo, no
    await importFile(
      page,
      memFile(
        "transacciones.csv",
        csv(
          csvRow({ datetime: "2026-04-02T07:40:00Z", date: "2026-04-02", category: "TRADING", type: "BUY", asset_class: "STOCK", name: "ACME", symbol: ACME, shares: "2.01", price: "24.87", amount: "-50.00", transaction_id: "tr-abr" }),
          csvRow({ datetime: "2026-05-20T12:00:00Z", date: "2026-05-20", name: "SUPER", amount: "-12.40", transaction_id: "tr-super" }),
        ),
      ),
    );
    const report = page.getByRole("dialog");
    await expect(report.getByTestId("import-plans")).toContainText("1 compra estimada de tus planes se ha sustituido por la real");
    await expect(report.getByTestId("import-plans-disputed")).toContainText("1 compra estimada de tus planes no aparece");
    await closeSheet(page);
    await goTab(page, "cartera");
    await expect(acme(page).getByTestId("position-estimated")).toContainText("Incluye 2 compras estimadas");
    const disputed = plan(page).getByTestId("plan-disputed");
    await expect(disputed).toContainText("La compra estimada del lun, 4 may");
    await disputed.getByTestId("plan-keep").click();
    await expect(plan(page).getByTestId("plan-disputed")).toHaveCount(0);
    // Sigue sin duplicar: las mismas 2 estimadas y la real de abril
    await expect(acme(page).getByTestId("position-estimated")).toContainText("Incluye 2 compras estimadas");
    expect(errors).toEqual([]);
  });

  test("sin cotizaciones: la compra espera el precio de ese día y puedes ponerlo tú (cero peticiones)", async ({ page }) => {
    await start(page, { hasKey: true });
    await newPlan(page, { amount: "50", day: 2, start: "2026-05-01" });
    const pending = plan(page).getByTestId("plan-pending");
    await expect(pending).toContainText("Compra del lun, 4 may (50,00 €): falta el precio de ese día");
    await expect(pending).toContainText("Con las cotizaciones en línea se calcula sola");
    await pending.getByTestId("plan-pending-price").fill("25");
    await pending.getByRole("button", { name: "Apuntar" }).click();
    await expect(plan(page).getByTestId("plan-pending")).toHaveCount(0);
    await expect(acme(page).getByTestId("position-estimated")).toContainText("Incluye 1 compra estimada");
    expect(await calls(page)).toEqual([]);
  });

  test("pausar, reanudar, editar y borrar sin tocar lo ya apuntado", async ({ page }) => {
    await start(page);
    await enable(page);
    await newPlan(page, { amount: "50", day: 2, start: "2026-05-01" });
    await expect(acme(page).getByTestId("position-estimated")).toContainText("Incluye 1 compra estimada");

    await plan(page).getByTestId("plan-pause").click();
    await expect(plan(page)).toContainText("En pausa");
    await expect(plan(page).getByTestId("plan-next")).toHaveCount(0);
    await plan(page).getByTestId("plan-resume").click();
    await expect(plan(page)).toContainText("Activo");

    await plan(page).getByRole("button", { name: "Editar" }).click();
    const sheet = page.getByRole("dialog");
    await sheet.getByTestId("plan-amount").fill("80");
    await sheet.getByTestId("plan-day").selectOption("16");
    await sheet.getByTestId("plan-save").click();
    await expect(plan(page)).toContainText("80,00 € el día 16 de cada mes");
    await expect(plan(page).getByTestId("plan-next")).toContainText("mar, 16 jun");

    // Importe no válido: se explica y no se guarda
    await plan(page).getByRole("button", { name: "Editar" }).click();
    await page.getByRole("dialog").getByTestId("plan-amount").fill("0,5");
    await page.getByRole("dialog").getByTestId("plan-save").click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("entre 1 € y 1.000.000 €");
    await page.keyboard.press("Escape");

    await plan(page).getByTestId("plan-delete").click();
    await page.getByTestId("confirm-ok").click();
    await expect(plan(page)).toHaveCount(0);
    // La compra ya apuntada se queda
    await expect(acme(page).getByTestId("position-estimated")).toContainText("Incluye 1 compra estimada");
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`accesibilidad de los planes (${scheme}) y sin desbordes a 320 px`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await fixDate(page, NOW);
      await installFake(page, { hasKey: true });
      await page.goto("./");
      await importFile(page, SAMPLE_CSV);
      await closeSheet(page);
      await newPlan(page, { amount: "50", day: 2, start: "2026-05-01" });
      await expect(plan(page).getByTestId("plan-pending")).toBeVisible();
      expect(await axe(page), "cartera con planes").toEqual([]);
      await page.getByTestId("plan-new").click();
      await expect(page.getByRole("dialog").getByTestId("plan-save")).toBeVisible();
      expect(await axe(page), "hoja del plan").toEqual([]);
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 320, height: 700 });
      await noHorizontalOverflow(page);
    });
  }
});
