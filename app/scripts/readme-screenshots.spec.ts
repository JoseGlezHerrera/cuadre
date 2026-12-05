/**
 * Imágenes del README (docs/assets), generadas con el build real y los datos de ejemplo:
 *   npx vite build && npx playwright test -c playwright.readme.config.ts
 * Nunca uses datos reales: aquí solo entran los movimientos inventados de «Probar con datos de ejemplo».
 * Cada imagen sale en claro y en oscuro (el README elige con <picture> según el tema de GitHub), en WebP y con
 * fondo transparente, para que quede bien sobre el fondo de los dos temas.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { enable, start } from "../e2e/market-fake";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "docs", "assets");
mkdirSync(OUT, { recursive: true });

// El aviso de «datos de ejemplo» es útil en la app, pero en una captura solo estorba
const HIDE = `[data-testid="demo-banner"], .snack, .snackbar { display: none !important; }
  *, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }`;

/** Pantallas que se juntan en cada imagen, de izquierda a derecha. */
const DEMO_IMAGES: Record<string, string[]> = {
  portada: ["resumen", "cartera", "renta"],
  gastos: ["resumen-gastos", "movimientos"],
  renta: ["renta-detalle", "cartera-perdidas"],
  cuentas: ["bienvenida", "cuentas"],
};

async function hide(page: Page) {
  await page.addStyleTag({ content: HIDE });
  await page.evaluate(() => document.fonts.ready);
}
async function tab(page: Page, name: string) {
  await page.getByTestId(`tab-${name}`).click();
  await expect(page).toHaveURL(new RegExp(`#/${name}$`));
  await page.evaluate(() => window.scrollTo(0, 0));
}
/** Deja `el` justo debajo de la barra superior (que se queda fija al bajar). */
async function scrollTo(page: Page, selector: string) {
  await page.locator(selector).first().evaluate((el) => {
    const bar = document.querySelector(".appbar")?.getBoundingClientRect().height ?? 0;
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - bar - 12);
  });
}
const heading = (text: string) => `h2:text-is("${text}")`;

/** Capturas de una página, ya pintadas (dos fotogramas después del último cambio). */
function camera(page: Page) {
  const shots: Record<string, Buffer> = {};
  const shot = async (name: string) => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    shots[name] = await page.screenshot();
  };
  return { shots, shot };
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(scheme, () => {
    test.use({
      viewport: { width: 360, height: 760 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      colorScheme: scheme,
      locale: "es-ES",
      timezoneId: "Atlantic/Canary",
    });

    test(`imágenes con los datos de ejemplo (${scheme})`, async ({ page, browser }) => {
      const { shots, shot } = camera(page);
      await page.clock.setFixedTime(new Date("2026-06-15T10:00:00Z"));
      await page.goto("./");
      await hide(page);
      await expect(page.getByTestId("load-demo")).toBeVisible();
      await shot("bienvenida");

      await page.getByTestId("load-demo").click();
      await expect(page.locator(".hero")).toBeVisible();
      await hide(page);
      await shot("resumen");
      await scrollTo(page, '[aria-labelledby="ins-title"]');
      await shot("resumen-gastos");

      await tab(page, "movimientos");
      await expect(page.getByTestId("tx-row").first()).toBeVisible();
      await shot("movimientos");

      await tab(page, "cartera");
      await expect(page.locator(heading("Reparto"))).toBeVisible();
      await shot("cartera");
      await scrollTo(page, heading("Reparto"));
      await shot("cartera-reparto");
      await scrollTo(page, heading("Pérdidas que compensan"));
      await shot("cartera-perdidas");
      await page.getByTestId("simulate-XX0000000011").click();
      await expect(page.getByTestId("sell-result")).toBeVisible();
      await shot("si-vendo");
      await page.keyboard.press("Escape");

      await tab(page, "renta");
      await expect(page.getByTestId("tax-estimate")).toBeVisible();
      await shot("renta");
      await scrollTo(page, heading("Intereses y dividendos"));
      await shot("renta-detalle");

      await tab(page, "ajustes");
      await expect(page.locator(heading("Tus cuentas"))).toBeVisible();
      await scrollTo(page, heading("Tus cuentas"));
      await shot("cuentas");

      await compose(browser, scheme === "dark", DEMO_IMAGES, shots);
    });

    // Con las cotizaciones en línea y el transporte simulado de las pruebas (solo funciona en localhost), sobre el
    // CSV inventado de las pruebas (ACME y NUEVA): no se pide nada a internet
    test(`imágenes con cotizaciones y planes (${scheme})`, async ({ page, browser }) => {
      const { shots, shot } = camera(page);
      await start(page);
      await hide(page);
      await enable(page);
      await tab(page, "cartera");
      await page.getByTestId("plan-new").click();
      const sheet = page.getByRole("dialog", { name: "Nuevo plan de inversión" });
      await sheet.getByTestId("plan-asset").selectOption("US0000000001");
      await sheet.getByTestId("plan-amount").fill("50");
      await sheet.getByTestId("plan-day").selectOption("2");
      await sheet.getByTestId("plan-start").fill("2026-03-01");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await shot("plan-nuevo");
      await sheet.getByTestId("plan-save").click();
      await expect(sheet).toHaveCount(0);
      const acme = page.getByTestId("position").filter({ hasText: "ACME" });
      await expect(acme.getByTestId("position-estimated")).toContainText("Incluye 3 compras estimadas");
      await scrollTo(page, heading("Planes de inversión"));
      await shot("planes");
      await scrollTo(page, heading("Posiciones"));
      await shot("posiciones");
      await page.getByTestId("simulate-US0000000001").click();
      await expect(page.getByTestId("sell-live-note")).toBeVisible();
      await shot("si-vendo-en-vivo");
      await compose(browser, scheme === "dark", { cartera: ["posiciones", "si-vendo-en-vivo"], planes: ["plan-nuevo", "planes"] }, shots);
    });

    test(`imágenes del buscador (${scheme})`, async ({ page, browser }) => {
      const { shots, shot } = camera(page);
      await start(page);
      await hide(page);
      await enable(page);
      await tab(page, "cartera");
      await page.getByTestId("market-open").click();
      const search = page.getByRole("dialog", { name: "Buscar en el mercado" });
      await search.getByTestId("market-query").fill("nvidia");
      await expect(search.getByTestId("market-result")).toHaveCount(1);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await shot("buscar");
      await search.getByTestId("market-result").click();
      const asset = page.getByRole("dialog", { name: "NVIDIA Corporation" });
      await expect(asset.getByTestId("price-chart")).toBeVisible();
      await asset.getByTestId("range-1A").click();
      await expect(asset.getByTestId("price-chart")).toBeVisible();
      await shot("ficha");
      await asset.getByTestId("asset-watch").click();
      await expect(asset.getByTestId("asset-watch")).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("watch-row")).toHaveCount(1);
      await scrollTo(page, heading("Mercado"));
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await shot("mercado");
      await compose(browser, scheme === "dark", { buscador: ["buscar", "ficha", "mercado"] }, shots);
    });
  });
}

/** Pantallas en fila, con esquinas redondeadas y un borde del color de los bordes de GitHub, en WebP. */
async function compose(browser: Browser, dark: boolean, images: Record<string, string[]>, shots: Record<string, Buffer>) {
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  for (const [name, screens] of Object.entries(images)) {
    const imgs = screens.map((s) => `<img src="data:image/png;base64,${shots[s].toString("base64")}" alt="">`).join("");
    await page.setContent(`<!doctype html><html><head><style>
      html, body { margin: 0; background: transparent; }
      .row { display: inline-flex; gap: 32px; padding: 20px 24px 32px; align-items: flex-start; }
      img { width: 300px; display: block; border-radius: 28px; border: 1px solid ${dark ? "#3d444d" : "#d1d9e0"};
        box-shadow: ${dark ? "none" : "0 10px 24px rgb(31 35 40 / 0.12)"}; }
    </style></head><body><div class="row">${imgs}</div></body></html>`);
    await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
    const png = await page.locator(".row").screenshot({ omitBackground: true });
    // WebP con transparencia, con el codificador del propio navegador (sin herramientas aparte)
    const webp = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext("2d")!.drawImage(img, 0, 0);
      return c.toDataURL("image/webp", 0.86).split(",")[1];
    }, png.toString("base64"));
    writeFileSync(join(OUT, `${name}-${dark ? "oscuro" : "claro"}.webp`), Buffer.from(webp, "base64"));
  }
  await ctx.close();
}
