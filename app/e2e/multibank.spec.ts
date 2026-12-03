import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { axe, BANK_XLSX, CAIXABANK_CSV, CAIXABANK_N43, N26_CSV, REVOLUT_CSV, CAIXABANK_XLS, closeSheet, fixDate, goTab, importFile, memFile, noHorizontalOverflow, SAMPLE_CSV, watchErrors } from "./helpers";

// Banco inventado que la app no conoce: cabecera en español, decimales con coma y saldo
const BANK_X = "Fecha;Concepto;Importe;Saldo\n01/11/2026;CAFETERIA CENTRAL;-2,40;97,60\n02/11/2026;NOMINA EMPRESA;1.500,00;1.597,60";

/** Tras «Importar» en el mapeo, su hoja baja mientras sube la del informe: se espera a que se vaya. */
async function submitMapping(page: Page) {
  await page.getByTestId("map-submit").click();
  await expect(page.getByTestId("mapping-sheet")).toHaveCount(0);
}

test.describe("varios bancos", () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = watchErrors(page);
    await fixDate(page, "2026-12-02T10:00:00Z");
    await page.goto("./");
  });
  test.afterEach(() => {
    expect(errors).toEqual([]);
  });

  test("CaixaBank (Excel): se reconoce solo y cada movimiento sabe de qué cuenta es", async ({ page }) => {
    await importFile(page, CAIXABANK_XLS);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("15 movimientos nuevos");
    await expect(page.getByTestId("import-account")).toContainText("CaixaBank ···3456");
    await expect(page.getByTestId("import-own-iban")).toContainText("ES19 •••• 3456");
    await expect(dialog).toContainText("aún no sabe interpretar (Tarjeta)");
    await dialog.getByRole("button", { name: "Ver movimientos" }).click();
    await expect(page).toHaveURL(/#\/movimientos$/);
    const row = page.getByTestId("tx-row").filter({ hasText: "SUPERMERCADO EL PINO" });
    await expect(row).toContainText("Supermercado");
    await row.click();
    const detail = page.getByRole("dialog");
    await expect(detail).toContainText("CaixaBank ···3456");
    await expect(detail).toContainText("CRV*SUPERMERCADO EL PINO");
    await closeSheet(page);
    // Reimportar el mismo archivo no duplica nada
    await importFile(page, CAIXABANK_XLS);
    await expect(page.getByRole("dialog")).toContainText("No había movimientos nuevos");
  });

  test("Norma 43: se importa sola y no duplica lo que ya llegó en Excel", async ({ page }) => {
    await importFile(page, CAIXABANK_N43);
    await expect(page.getByTestId("mapping-sheet")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toContainText("15 movimientos nuevos");
    await expect(page.getByTestId("import-account")).toContainText("CaixaBank ···3456");
    await expect(page.getByTestId("import-own-iban")).toContainText("ES19 •••• 3456");
    await closeSheet(page);
    // El mismo extracto en Excel: ya estaba todo
    await importFile(page, CAIXABANK_XLS);
    await expect(page.getByRole("dialog")).toContainText("No había movimientos nuevos");
  });

  test("Excel moderno (.xlsx) de otro banco: la propuesta de columnas vale sin tocarla", async ({ page }) => {
    await importFile(page, BANK_XLSX);
    await expect(page.getByTestId("mapping-sheet")).toBeVisible();
    // Vista previa de lo más reciente, incluida la fila con el importe escrito como texto («−45,00 €»)
    await expect(page.getByTestId("map-preview")).toContainText("GASOLINERA DEMO, TELDE");
    await expect(page.getByTestId("map-preview")).toContainText("-45,00");
    await page.getByTestId("map-name").fill("Banco ejemplo");
    await submitMapping(page);
    await expect(page.getByRole("dialog")).toContainText("7 movimientos nuevos");
    await expect(page.getByRole("dialog")).not.toContainText("no cuadra");
    await closeSheet(page);
    // La segunda vez, directo
    await importFile(page, BANK_XLSX);
    await expect(page.getByRole("dialog")).toContainText("No había movimientos nuevos");
  });

  test("estado de cada cuenta: al día hasta, y el hueco entre dos importaciones hasta que se completa", async ({ page }) => {
    // Dos exports de CaixaBank sacados del de ejemplo (Windows-1252): hasta el 12 y desde el 20 de noviembre
    const lines = readFileSync(CAIXABANK_CSV).toString("latin1").split("\r\n");
    const day = (l: string) => Number(l.slice(0, 2));
    const part = (keep: (d: number) => boolean) =>
      Buffer.from([...lines.slice(0, 3), ...lines.slice(3).filter((l) => l && keep(day(l)))].join("\r\n"), "latin1");
    await importFile(page, memFile("hasta-el-12.csv", part((d) => d <= 12)));
    await expect(page.getByRole("dialog")).toContainText("7 movimientos nuevos");
    await expect(page.getByTestId("import-gap")).toHaveCount(0);
    await closeSheet(page);
    await importFile(page, memFile("desde-el-20.csv", part((d) => d >= 20)));
    await expect(page.getByTestId("import-gap")).toContainText("Faltan movimientos de CaixaBank ···3456 entre el 12 nov y el 20 nov");
    await closeSheet(page);
    await goTab(page, "ajustes");
    const status = page.getByTestId("account-status");
    await expect(status).toContainText("Al día hasta el 30 nov");
    await expect(status).toContainText("Faltan movimientos entre el 12 nov y el 20 nov");
    // Con el export completo se rellena el hueco (y no se duplica nada)
    await importFile(page, CAIXABANK_CSV);
    await expect(page.getByRole("dialog")).toContainText("2 movimientos nuevos");
    await closeSheet(page);
    await expect(status).toContainText("15 movimientos");
    await expect(status).not.toContainText("Faltan movimientos");
  });

  test("Revolut y N26 se importan solos; de Revolut solo lo completado", async ({ page }) => {
    await importFile(page, REVOLUT_CSV);
    await expect(page.getByTestId("mapping-sheet")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toContainText("9 movimientos nuevos");
    await expect(page.getByRole("dialog")).toContainText("No se importan 2 movimientos sin completar");
    await closeSheet(page);
    await importFile(page, N26_CSV);
    await expect(page.getByTestId("mapping-sheet")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toContainText("7 movimientos nuevos");
    await closeSheet(page);
    await goTab(page, "ajustes");
    const status = page.getByTestId("account-status");
    await expect(status).toContainText("Revolut");
    await expect(status).toContainText("N26 · Viaje");
    // Los recordatorios son notificaciones de Android: en la web no aparecen
    await expect(page.getByTestId("reminder")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Probar un aviso" })).toHaveCount(0);
  });

  test("banco desconocido: se mapean las columnas una vez, se recuerda y se puede olvidar", async ({ page }) => {
    await importFile(page, memFile("banco-x.csv", BANK_X));
    await expect(page.getByTestId("mapping-sheet")).toBeVisible();
    // Propuesta automática, con vista previa de cómo quedará
    await expect(page.getByTestId("map-date")).toHaveValue("0");
    await expect(page.getByTestId("map-description")).toHaveValue("1");
    await expect(page.getByTestId("map-amount")).toHaveValue("2");
    await expect(page.getByTestId("map-balance")).toHaveValue("3");
    await expect(page.getByTestId("map-preview")).toContainText("NOMINA EMPRESA");
    await expect(page.getByTestId("map-preview")).toContainText("1500,00");
    await page.getByTestId("map-name").fill("Banco X");
    await submitMapping(page);
    await expect(page.getByRole("dialog")).toContainText("2 movimientos nuevos");
    await expect(page.getByTestId("import-profile-saved")).toContainText("Banco X");
    await closeSheet(page);

    // La próxima vez se importa sin preguntar y sin duplicar
    await importFile(page, memFile("banco-x-diciembre.csv", `${BANK_X}\n03/11/2026;PANADERIA;-1,10;1.596,50`));
    await expect(page.getByRole("dialog")).toContainText("1 movimiento nuevo");
    await expect(page.getByTestId("mapping-sheet")).toHaveCount(0);
    await closeSheet(page);

    await goTab(page, "ajustes");
    const formats = page.getByTestId("profiles");
    await expect(formats).toContainText("Banco X");
    await formats.getByRole("button", { name: "Olvidar el formato Banco X" }).click();
    await expect(page.getByText("Cuando importes un archivo de un banco que la app no conoce")).toBeVisible();
  });

  test("mapeo: los errores se explican y cancelar no importa nada", async ({ page }) => {
    await importFile(page, memFile("banco-x.csv", BANK_X));
    await page.getByTestId("map-description").selectOption("0");
    await page.getByTestId("map-submit").click();
    await expect(page.getByRole("alert")).toContainText("misma columna para dos cosas");
    await page.getByTestId("map-description").selectOption("1");
    await page.getByTestId("map-name").fill("");
    await page.getByTestId("map-submit").click();
    await expect(page.getByRole("alert")).toContainText("Ponle un nombre a la cuenta");
    // Formato de fecha equivocado: la vista previa avisa antes de importar
    await page.getByTestId("map-date-order").selectOption("ymd");
    await expect(page.getByTestId("map-preview")).toContainText("fecha no válida");
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByTestId("mapping-sheet")).toHaveCount(0);
    await expect(page.getByText("¿Te cuadran las cuentas?")).toBeVisible();
  });

  test("Trade Republic y CaixaBank juntos: filtro por cuenta en Movimientos", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    await expect(page.getByTestId("account-filter")).toHaveCount(0);
    await importFile(page, CAIXABANK_XLS);
    await expect(page.getByRole("dialog")).toContainText("Es una cuenta nueva");
    await page.getByRole("dialog").getByRole("button", { name: "Ver movimientos" }).click();
    const filter = page.getByTestId("account-filter");
    await filter.selectOption("Trade Republic");
    await expect(page.getByText("Ningún movimiento de este mes coincide con los filtros.")).toBeVisible();
    await filter.selectOption("CaixaBank ···3456");
    await expect(page.getByTestId("tx-row").first()).toBeVisible();
  });

  test("XSS: cabeceras y celdas de un CSV desconocido se muestran como texto", async ({ page }) => {
    await page.evaluate(() => ((window as unknown as { __xss: number }).__xss = 0));
    const evil = '<img src=x onerror="window.__xss=1">';
    await importFile(page, memFile("x.csv", `Fecha;${evil};Importe\n01/11/2026;"<svg onload=""window.__xss=2"">";-1,00`));
    await expect(page.getByTestId("mapping-sheet")).toContainText(evil);
    await submitMapping(page);
    await closeSheet(page);
    expect(await page.evaluate(() => (window as unknown as { __xss: number }).__xss)).toBe(0);
    expect(await page.locator("img[src='x'], svg[onload]").count()).toBe(0);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`accesibilidad del mapeo y del informe multibanco, modo ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await importFile(page, memFile("banco-x.csv", BANK_X));
      await expect(page.getByTestId("mapping-sheet")).toBeVisible();
      expect(await axe(page), "mapeo").toEqual([]);
      await page.getByTestId("map-amount-mode").selectOption("split");
      expect(await axe(page), "mapeo con cargos y abonos").toEqual([]);
      await page.getByRole("button", { name: "Cancelar" }).click();
      await expect(page.getByTestId("mapping-sheet")).toHaveCount(0);
      await importFile(page, CAIXABANK_XLS);
      await expect(page.getByTestId("import-own-iban")).toBeVisible();
      expect(await axe(page), "informe de CaixaBank").toEqual([]);
      await closeSheet(page);
      await goTab(page, "ajustes");
      await expect(page.getByTestId("account-status")).toBeVisible();
      expect(await axe(page), "ajustes con el estado de las cuentas").toEqual([]);
    });
  }

  test("en 360 px con texto al 130 %: el mapeo no desborda", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 700 });
    await page.addStyleTag({ content: "html { font-size: 130% !important; }" });
    const wide = "Fecha de la operación contable;Descripción ampliada del movimiento;Importe en euros;Saldo disponible tras el movimiento;Referencia";
    await importFile(page, memFile("ancho.csv", `${wide}\n01/11/2026;${"CONCEPTO MUY LARGO ".repeat(8)};-2,40;97,60;REF-0001`));
    await expect(page.getByTestId("mapping-sheet")).toBeVisible();
    await noHorizontalOverflow(page);
    await page.getByTestId("map-name").fill("Ancho");
    await submitMapping(page);
    await expect(page.getByRole("dialog")).toContainText("1 movimiento nuevo");
    await noHorizontalOverflow(page);
  });
});
