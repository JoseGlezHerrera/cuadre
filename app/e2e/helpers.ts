import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
export const SAMPLE_CSV = join(here, "..", "src", "core", "__tests__", "fixtures", "sample.csv");
export const CAIXABANK_XLS = join(here, "..", "src", "core", "import", "__tests__", "fixtures", "caixabank-ejemplo.xls");
export const BANK_XLSX = join(here, "..", "src", "core", "import", "__tests__", "fixtures", "banco-ejemplo.xlsx");
export const CAIXABANK_CSV = join(here, "..", "src", "core", "import", "__tests__", "fixtures", "caixabank-ejemplo.csv");
export const REVOLUT_CSV = join(here, "..", "src", "core", "import", "__tests__", "fixtures", "revolut-ejemplo.csv");
export const N26_CSV = join(here, "..", "src", "core", "import", "__tests__", "fixtures", "n26-ejemplo.csv");
export const CAIXABANK_N43 = join(here, "..", "src", "core", "import", "__tests__", "fixtures", "caixabank-ejemplo.n43");
export const HEADER = readFileSync(SAMPLE_CSV, "utf8").split("\n")[0];

/** Fila CSV con valores por defecto (tarjeta de 1 €) sobre la cabecera real del export. */
export function csvRow(over: Record<string, string>): string {
  const cols = HEADER.split(",").map((c) => c.replace(/"/g, ""));
  const base: Record<string, string> = {
    datetime: "2026-04-01T10:00:00Z",
    date: "2026-04-01",
    account_type: "DEFAULT",
    category: "CASH",
    type: "CARD_TRANSACTION",
    amount: "-1",
    currency: "EUR",
    transaction_id: "x-1",
    ...over,
  };
  return cols.map((c) => `"${(base[c] ?? "").replace(/"/g, '""')}"`).join(",");
}
export const csv = (...rows: string[]) => [HEADER, ...rows].join("\n");

/** Recoge errores de consola y de página para exigir cero al final de cada prueba. */
/** Errores de consola y de página, y cualquier petición fuera del origen permitido (la app no debe llamar a nadie). */
export function watchErrors(page: Page, allowedOrigin = "http://localhost:4173/"): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("request", (r) => {
    const u = r.url();
    if (!u.startsWith(allowedOrigin) && !u.startsWith("data:") && !u.startsWith("blob:")) errors.push(`petición externa: ${u}`);
  });
  return errors;
}

export async function importFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  await page.getByTestId("csv-input").first().setInputFiles(file);
}

export async function closeSheet(page: Page) {
  await page.getByRole("dialog").getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

export async function goTab(page: Page, tab: "resumen" | "movimientos" | "cartera" | "renta" | "ajustes") {
  await page.getByTestId(`tab-${tab}`).click();
  await expect(page).toHaveURL(new RegExp(`#/${tab}$`));
}

/** Fija la fecha del navegador (el simulador y la Renta dependen del día de hoy). */
export async function fixDate(page: Page, iso = "2026-06-01T10:00:00Z") {
  await page.clock.setFixedTime(new Date(iso));
}

export async function noHorizontalOverflow(page: Page) {
  const { sw, w } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
  expect(sw, "la página no debe desbordar en horizontal").toBeLessThanOrEqual(w);
  // Como <main> recorta (overflow-x: clip) para que nada ensanche el viewport del móvil, scrollWidth ya no
  // basta: se revisa elemento a elemento que nada se salga de la pantalla (también capas fijas como la
  // navegación o las hojas), que nada quede recortado por su contenedor y que no aparezcan barras de scroll
  // horizontales no previstas (las intencionadas llevan data-scroll-x).
  const problems = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const describe = (el: Element) => {
      // Un <path> no dice nada: se describe el elemento HTML que contiene el icono
      const host = el instanceof SVGElement ? (el.closest("svg")?.parentElement ?? el) : el;
      const tag = el === host ? "" : `${el.tagName.toLowerCase()} en `;
      return `${tag}<${host.tagName.toLowerCase()} class="${host.getAttribute("class") ?? ""}"> «${(host.textContent ?? "").trim().slice(0, 30)}»`;
    };
    const out: string[] = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest(".sr-only")) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || cs.opacity === "0") continue;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      // Se mide también dónde acaba de verdad el texto: un texto que se sale de su caja (nowrap) no cambia
      // el rectángulo del elemento. Si el propio elemento recorta (ellipsis), su texto no cuenta.
      let { left: rl, right: rr } = box;
      if (cs.overflowX === "visible") {
        for (const n of el.childNodes) {
          if (n.nodeType !== Node.TEXT_NODE || !n.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          const t = range.getBoundingClientRect();
          if (t.width > 0) {
            rl = Math.min(rl, t.left);
            rr = Math.max(rr, t.right);
          }
        }
      }
      const r = { left: rl, right: rr };
      if (/auto|scroll/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1 && !el.hasAttribute("data-scroll-x")) {
        out.push(`scroll horizontal no previsto en ${describe(el)}`);
      }
      // Caja que lo contiene: el primer antepasado que recorta (overflow) o que es una superficie visible de la
      // interfaz (tarjeta, grupo, aviso, hoja, botón...). Lo que asoma fuera de su tarjeta es un defecto aunque
      // nada lo recorte: en escritorio pisaría la columna de al lado.
      const SURFACE = ".panel, .group, .hero, .notice, .sheet, .btn, .chip";
      let left = 0;
      let right = vw;
      let scrolls = false;
      for (let node: Element = el; node.parentElement && node.parentElement !== document.body; node = node.parentElement) {
        if (getComputedStyle(node).position === "fixed") break; // su caja es la ventana
        const parent = node.parentElement;
        const o = getComputedStyle(parent).overflowX;
        if (o === "auto" || o === "scroll") {
          scrolls = true;
          break;
        }
        if (o === "hidden" || o === "clip" || parent.matches(SURFACE)) {
          const q = parent.getBoundingClientRect();
          left = Math.max(q.left, 0);
          right = Math.min(q.right, vw);
          break;
        }
      }
      if (!scrolls && (r.right > right + 1 || r.left < left - 1)) out.push(`se sale de su caja: ${describe(el)}`);
    }
    return out.slice(0, 6);
  });
  expect(problems, "desbordes o recortes horizontales").toEqual([]);
}

/** Infracciones graves o críticas de axe (WCAG 2.2 AA) en lo que se ve ahora. */
export async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
}

/** Archivo en memoria para el selector. */
export const memFile = (name: string, content: string | Buffer, mimeType = "text/csv") => ({
  name,
  mimeType,
  buffer: Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8"),
});
