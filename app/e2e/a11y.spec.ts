import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { fixDate, goTab, noHorizontalOverflow, watchErrors } from "./helpers";

const TABS = ["resumen", "movimientos", "cartera", "renta", "ajustes"] as const;

async function axe(page: import("@playwright/test").Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}

for (const scheme of ["light", "dark"] as const) {
  test(`accesibilidad (axe, WCAG 2.2 AA) en todas las pantallas, modo ${scheme}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await fixDate(page);
    await page.goto("./");
    expect(await axe(page), "bienvenida").toEqual([]);
    await page.getByTestId("load-demo").click();
    await page.getByRole("button", { name: "Cerrar aviso" }).click();
    for (const tab of TABS) {
      await goTab(page, tab);
      expect(await axe(page), tab).toEqual([]);
    }
    await goTab(page, "cartera");
    await page.locator("[data-testid^=simulate-]").first().click();
    expect(await axe(page), "simulador").toEqual([]);
    expect(errors).toEqual([]);
  });
}

test("teclado: navegación, Escape cierra la hoja y el foco vuelve", async ({ page }) => {
  await fixDate(page);
  await page.goto("./");
  await page.getByTestId("load-demo").click();
  await page.getByTestId("tab-movimientos").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/movimientos$/);
  const row = page.getByTestId("tx-row").first();
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  // El foco queda atrapado en la hoja
  for (let i = 0; i < 8; i++) await page.keyboard.press("Tab");
  expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row).toBeFocused();
});

for (const [width, scale] of [
  [320, 130],
  [360, 100],
  [412, 150],
] as const) {
  test(`texto al ${scale} % en ${width} px: sin desbordes ni etiquetas cortadas`, async ({ page }) => {
    // El tamaño de texto se aplica antes de cargar, como en un móvil que ya lo tiene configurado.
    // (Cambiarlo en caliente no reevalúa las container queries en em en Chromium.)
    await page.addInitScript((pct) => {
      document.addEventListener("DOMContentLoaded", () => {
        const st = document.createElement("style");
        st.textContent = `html { font-size: ${pct}% !important; }`;
        document.head.appendChild(st);
      });
    }, scale);
    await page.setViewportSize({ width, height: 700 });
    await fixDate(page);
    await page.goto("./");
    await page.getByTestId("load-demo").click();
    for (const tab of TABS) {
      await goTab(page, tab);
      await noHorizontalOverflow(page);
      // Etiquetas de la navegación: o se leen enteras o la barra pasa a solo iconos (nunca «Movi…»)
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll("nav .label")]
          .filter((l) => l.getBoundingClientRect().width > 1 && l.scrollWidth > l.clientWidth + 0.5)
          .map((l) => l.textContent),
      );
      expect(cut, "etiquetas de navegación cortadas").toEqual([]);
      // El botón de importar nunca se aplasta
      const squeezed = await page.evaluate(() => {
        const b = document.querySelector(".appbar .btn");
        return b ? b.scrollWidth > b.clientWidth + 1 : false;
      });
      expect(squeezed, "botón Importar aplastado").toBe(false);
    }
  });
}
