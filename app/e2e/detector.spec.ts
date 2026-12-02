// Pruebas del propio detector de desbordes (helpers.ts): si dejara de ver estos defectos inyectados,
// las pruebas de diseño pasarían en verde sin comprobar nada.
import { expect, test } from "@playwright/test";
import { closeSheet, goTab, importFile, noHorizontalOverflow, SAMPLE_CSV } from "./helpers";
test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await importFile(page, SAMPLE_CSV);
  await closeSheet(page);
});
test("detector: detecta texto que se sale del gráfico", async ({ page }) => {
  await page.evaluate(() => {
    const cols = document.querySelectorAll(".plot .col");
    const s = document.createElement("span");
    s.className = "value num";
    s.style.cssText = "position:absolute;left:-20%;right:-20%;top:0;text-align:center;white-space:nowrap";
    s.textContent = "+876.543.210.987.654 € +876.543.210.987.654 €";
    cols[cols.length - 1].appendChild(s);
  });
  await expect(noHorizontalOverflow(page)).rejects.toThrow(/se sale de su caja/);
});
test("detector: detecta un elemento que desborda la pantalla", async ({ page }) => {
  await goTab(page, "renta");
  await page.evaluate(() => {
    const d = document.createElement("div");
    d.style.cssText = "width: 2000px; height: 10px";
    document.querySelector("main")!.appendChild(d);
  });
  await expect(noHorizontalOverflow(page)).rejects.toThrow(/se sale de su caja/);
});
test("detector: detecta scroll horizontal no previsto dentro de una hoja", async ({ page }) => {
  await goTab(page, "cartera");
  await page.getByTestId("simulate-US0000000001").click();
  await page.evaluate(() => {
    const d = document.createElement("div");
    d.style.cssText = "width: 2000px; height: 10px";
    document.querySelector(".sheet .body")!.appendChild(d);
  });
  await expect(noHorizontalOverflow(page)).rejects.toThrow(/scroll horizontal no previsto/);
});
test("detector: sin falsos positivos en la app limpia", async ({ page }) => {
  for (const tab of ["resumen", "movimientos", "cartera", "renta", "ajustes"] as const) {
    await goTab(page, tab);
    await noHorizontalOverflow(page);
  }
  // Barra del gráfico seleccionada con el ratón encima (su etiqueta es más ancha que la columna a propósito)
  await goTab(page, "resumen");
  await page.locator(".plot .col:not([disabled])").last().hover();
  await noHorizontalOverflow(page);
});
