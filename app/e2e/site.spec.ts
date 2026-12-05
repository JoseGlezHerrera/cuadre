/**
 * Web pública (GitHub Pages): portada, política de privacidad y 404. Sirve ../site-dist bajo /cuadre/ igual
 * que Pages (incluida la 404 propia). Necesita `npm run build:site`; si no existe site-dist, se salta.
 */
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { loadDemo } from "../src/core/data";
import { monthSummary } from "../src/core/reports";
import { emptyData } from "../src/core/types";
import { noHorizontalOverflow, watchErrors } from "./helpers";

const SITE = resolve(fileURLToPath(import.meta.url), "..", "..", "..", "site-dist");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

let server: Server;
let base = "";
test.skip(!existsSync(join(SITE, "index.html")), "Falta site-dist: ejecuta npm run build:site");
test.beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    let rel = decodeURIComponent(url.pathname);
    if (!rel.startsWith("/cuadre/")) rel = "/cuadre/404.html";
    rel = rel.slice("/cuadre/".length) || "index.html";
    if (rel.endsWith("/")) rel += "index.html";
    const file = normalize(join(SITE, rel));
    const ok = file.startsWith(SITE) && existsSync(file) && !file.endsWith("/");
    const path = ok ? file : join(SITE, "404.html");
    res.writeHead(ok ? 200 : 404, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" });
    res.end(readFileSync(path));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cuadre/`;
});
test.afterAll(() => server?.close());

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

for (const scheme of ["light", "dark"] as const) {
  test(`portada y política: accesibles (${scheme}), sin errores ni peticiones externas`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const errors = watchErrors(page, new URL(base).origin + "/");
    for (const path of ["", "privacidad.html", "no-existe"]) {
      await page.goto(base + path);
      await page.evaluate(() => document.fonts.ready);
      const { violations } = await new AxeBuilder({ page }).withTags(WCAG).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`), path || "portada").toEqual([]);
      await noHorizontalOverflow(page);
    }
    expect(errors.filter((e) => !/404/.test(e))).toEqual([]);
  });
}

test("la portada lleva a la app, que arranca y funciona bajo /cuadre/app/", async ({ page }) => {
  await page.goto(base);
  await page.getByRole("link", { name: "Probar en el navegador" }).click();
  await expect(page).toHaveURL(/\/cuadre\/app\/(#\/resumen)?$/);
  await page.getByTestId("load-demo").click();
  await expect(page.getByTestId("demo-banner")).toBeVisible();
});

test("app publicada: CSP estricta (sin scripts en línea) y todo funciona sin violaciones", async ({ page }) => {
  const errors = watchErrors(page, new URL(base).origin + "/");
  await page.goto(base + "app/");
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(csp).toContain("script-src 'self';");
  expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
  await page.getByTestId("load-demo").click();
  for (const tab of ["movimientos", "cartera", "renta", "ajustes", "resumen"]) {
    await page.getByTestId(`tab-${tab}`).click();
    await expect(page).toHaveURL(new RegExp(`#/${tab}$`));
  }
  await page.getByTestId("tab-cartera").click();
  await page.getByTestId("simulate-XX0000000011").click();
  await expect(page.getByTestId("sell-result")).toBeVisible();
  expect(errors).toEqual([]);
});

/** «1850,00», «−717,56», «+272,41 €» → céntimos */
const cents = (s: string) => {
  const m = /([+−-]?)\s*(\d+),(\d{2})/.exec(s.replace(/\s/g, ""));
  if (!m) throw new Error(`No es un importe: ${s}`);
  return (m[1] === "−" || m[1] === "-" ? -1 : 1) * (Number(m[2]) * 100 + Number(m[3]));
};

test("el cuadre de la portada cuadra y sale de los datos de ejemplo de la app, no de la imaginación", async ({ page }) => {
  await page.goto(base);
  const slip = page.getByTestId("slip");
  const amounts = (await slip.locator(".ledger dd").allInnerTexts()).map(cents);
  const total = cents(await page.getByTestId("slip-total").locator(".total-figure").innerText());
  expect(amounts.reduce((a, b) => a + b, 0)).toBe(total);

  // Mayo de 2026 de «Probar con datos de ejemplo», con la fecha de las capturas de la tienda
  const demo = monthSummary(loadDemo(emptyData(), new Date("2026-06-15T10:00:00Z")).transactions, "2026-05");
  expect(total).toBe(Math.round(demo.saved * 100));
  expect(amounts.filter((a) => a > 0).reduce((a, b) => a + b, 0)).toBe(Math.round(demo.income * 100));
  const shown = Object.fromEntries(
    await slip.locator(".ledger .line").evaluateAll((lines) =>
      lines.map((l) => [l.querySelector("dt")!.firstChild!.textContent!.trim(), l.querySelector("dd")!.textContent!]),
    ),
  );
  for (const c of demo.byCategory.slice(0, 3)) expect(cents(shown[c.category])).toBe(-Math.round(c.amount * 100));
  const rest = demo.byCategory.slice(3).reduce((a, c) => a + Math.round(c.amount * 100), 0);
  expect(cents(shown["Otras cuatro categorías"])).toBe(-rest);
  expect(demo.byCategory).toHaveLength(7);
  await expect(page.getByTestId("slip-total")).toContainText(`${demo.invested.toFixed(2).replace(".", ",")} €`);

  // Y el balance de la privacidad da cero
  for (const v of await page.getByTestId("zero").locator("dd").allInnerTexts()) expect(v).toBe("0");
  await expect(page.getByTestId("zero").locator(".total-figure")).toHaveText("0bytes");
  // «Scripts en esta página: 0» es verdad
  expect(await page.locator("script").count()).toBe(0);
});

test("política alojada: completa, con la parte en inglés marcada y sin marcadores", async ({ page }) => {
  await page.goto(base + "privacidad.html");
  await expect(page.getByRole("heading", { level: 1, name: "Política de privacidad de Cuadre" })).toBeVisible();
  await expect(page.getByText("Cuadre no recoge ni comparte tus datos", { exact: false }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cotizaciones en línea (opcionales, solo en Android)" })).toBeVisible();
  await expect(page.locator('[lang="en"]').getByRole("heading", { name: "Privacy policy (English)" })).toBeVisible();
  await expect(page.getByRole("link", { name: "jose.gonzalezh@protonmail.com" }).first()).toHaveAttribute("href", "mailto:jose.gonzalezh@protonmail.com");
  expect(await page.content()).not.toContain("{{");
});

test("la 404 responde 404 y enlaza a la portada desde cualquier profundidad", async ({ page }) => {
  const res = await page.goto(base + "a/b/c");
  expect(res?.status()).toBe(404);
  await page.getByRole("link", { name: "Ir a la portada de Cuadre" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "¿Te cuadran las cuentas?" })).toBeVisible();
});

for (const width of [320, 390, 1280]) {
  test(`portada a ${width} px: sin desbordes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(base);
    await page.evaluate(() => document.fonts.ready);
    await noHorizontalOverflow(page);
  });
}
