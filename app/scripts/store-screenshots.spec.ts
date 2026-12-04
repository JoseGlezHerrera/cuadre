/**
 * Capturas para la ficha de Google Play (y la web), generadas con el build real y los datos de ejemplo.
 *   npm run store:screenshots
 * Salida: ../store/screenshots/*.png (1080 × 1920, 9:16, dentro de los límites de Play: lados de 320 a 3840 px).
 * Nunca uses datos reales en capturas: aquí solo entran los movimientos inventados de «Probar con datos de ejemplo».
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "store", "screenshots");
mkdirSync(OUT, { recursive: true });
mkdirSync(join(ROOT, "site", "img"), { recursive: true });

// El aviso de «datos de ejemplo» es útil en la app, pero en una captura de tienda solo estorba
const HIDE = `[data-testid="demo-banner"], .snack, .snackbar { display: none !important; }
  *, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }`;

async function open(page: Page) {
  await page.clock.setFixedTime(new Date("2026-06-15T10:00:00Z"));
  await page.goto("./");
  await page.getByTestId("load-demo").click();
  await page.addStyleTag({ content: HIDE });
  await page.evaluate(() => document.fonts.ready);
}
async function tab(page: Page, name: string) {
  await page.getByTestId(`tab-${name}`).click();
  await expect(page).toHaveURL(new RegExp(`#/${name}$`));
  await page.evaluate(() => window.scrollTo(0, 0));
}
const shot = (page: Page, name: string) => page.screenshot({ path: join(OUT, `${name}.png`) });

for (const scheme of ["light", "dark"] as const) {
  test.describe(scheme, () => {
    test.use({
      viewport: { width: 360, height: 640 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      colorScheme: scheme,
      locale: "es-ES",
      timezoneId: "Atlantic/Canary",
    });

    test(`capturas ${scheme}`, async ({ page }) => {
      await open(page);
      const n = scheme === "light" ? ["1", "2", "3", "4"] : ["5", "6", "7", "8"];

      await expect(page.locator(".hero")).toBeVisible();
      await shot(page, `${n[0]}-resumen-${scheme}`);

      await tab(page, "movimientos");
      await expect(page.getByTestId("tx-row").first()).toBeVisible();
      await shot(page, `${n[1]}-movimientos-${scheme}`);

      await tab(page, "cartera");
      await page.getByTestId("simulate-XX0000000011").click();
      await expect(page.getByTestId("sell-result")).toBeVisible();
      await shot(page, `${n[2]}-si-vendo-${scheme}`);
      await page.keyboard.press("Escape");

      await tab(page, "renta");
      await expect(page.getByTestId("tax-estimate")).toBeVisible();
      await shot(page, `${n[3]}-renta-${scheme}`);
    });
  });
}

/**
 * Gráfico destacado de Play (1024 × 500) e imagen para previsualizar enlaces (1200 × 630), con las mismas
 * fuentes que la app: se pintan sobre la página de la app, que ya declara sus @font-face.
 */
const MARK = `<svg viewBox="0 0 24 24" fill="none" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
  <path d="M5 18V12M10 18V8M15 18V10" stroke="#fff"/><path d="M20 18V5" stroke="#FFC928"/></svg>`;
for (const [name, w, h] of [["store/play-feature-1024x500.png", 1024, 500]] as const) {
  test(`imagen de marca ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("./");
    await page.evaluate(
      ({ mark, w }) => {
        document.body.innerHTML = `<div class="brand-art"><div class="mark">${mark}</div><div class="words"><p class="name">Cuadre</p><p class="claim">¿Te cuadran las cuentas?</p></div></div>`;
        const st = document.createElement("style");
        st.textContent = `
          html, body { margin: 0; background: #0B4F8A; }
          .brand-art { width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; gap: ${w / 28}px; color: #fff; }
          .mark { width: ${w / 5.2}px; height: ${w / 5.2}px; }
          .mark svg { width: 100%; height: 100%; display: block; }
          .name { margin: 0; font: 800 ${w / 8.6}px/0.95 "Bricolage Grotesque", sans-serif; letter-spacing: -0.035em; }
          .claim { margin: ${w / 90}px 0 0; font: 500 ${w / 30}px/1.2 "Onest", sans-serif; color: rgb(255 255 255 / 0.86); }`;
        document.head.appendChild(st);
      },
      { mark: MARK, w },
    );
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(ROOT, name) });
  });
}

/** Imagen para previsualizar enlaces de la web: el mismo cuadre que la portada (scripts/og.html). */
test("imagen de marca 1200x630", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.goto(pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "og.html")).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(ROOT, "site", "img", "og.png") });
});
