import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { CAIXABANK_XLS, closeSheet, csv, csvRow, fixDate, goTab, importFile, noHorizontalOverflow, SAMPLE_CSV, watchErrors } from "./helpers";

const file = (name: string, content: string | Buffer, mimeType = "text/csv") => ({
  name,
  mimeType,
  buffer: Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8"),
});
// Durante la transición conviven el aviso que sale y el que entra: se actúa sobre el último
const alertWith = (page: Page, text: string | RegExp) => page.getByRole("alert").filter({ hasText: text }).last();
const closeAlert = (page: Page, text: string | RegExp) => alertWith(page, text).getByRole("button", { name: "Cerrar aviso" }).click();

test.describe("modo adversario", () => {
  let errors: string[];
  test.beforeEach(async ({ page }) => {
    errors = watchErrors(page);
    await fixDate(page);
    await page.goto("./");
  });

  test("XSS: HTML y javascript: en nombres de comercio se muestran como texto y nunca se ejecutan", async ({ page }) => {
    await page.evaluate(() => ((window as unknown as { __xss: number }).__xss = 0));
    const payloads = [
      '<img src=x onerror="window.__xss=1">',
      '"><svg onload="window.__xss=2">',
      "javascript:window.__xss=3",
      "{{ constructor.constructor('window.__xss=4')() }}",
    ];
    const rows = payloads.map((p, i) => csvRow({ transaction_id: `xss-${i}`, name: p, description: p, amount: "-5" }));
    await importFile(page, file("xss.csv", csv(...rows)));
    await closeSheet(page);
    await goTab(page, "movimientos");
    for (const p of payloads) await expect(page.getByTestId("tx-row").filter({ hasText: p.slice(0, 12) }).first()).toBeVisible();
    await page.getByTestId("tx-row").first().click();
    await closeSheet(page);
    expect(await page.evaluate(() => (window as unknown as { __xss: number }).__xss)).toBe(0);
    expect(await page.locator("img[src='x'], svg[onload]").count()).toBe(0);
    expect(errors).toEqual([]);
  });

  test("archivos hostiles: binario, vacío, solo cabecera, demasiado grande, PDF, .xlsx, Excel dañado y texto cualquiera", async ({ page }) => {
    const xls = readFileSync(CAIXABANK_XLS);
    const cases: [ReturnType<typeof file>, RegExp][] = [
      [file("foto.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 0xff, 0xfe]), "image/png"), /No reconozco este archivo/],
      [file("vacio.csv", ""), /vacío/],
      [file("cabecera.csv", csv()), /no contiene movimientos/],
      [file("enorme.csv", Buffer.alloc(10 * 1024 * 1024 + 1, 0x61)), /más de 10 MB/],
      [file("comillas.csv", `${csv()}\n"sin cerrar,`), /Comillas sin cerrar/],
      [file("extracto.pdf", "%PDF-1.7\n%âãÏÓ", "application/pdf"), /Es un PDF/],
      [file("movimientos.xlsx", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0])), /\.xlsx/],
      [file("roto.xls", xls.subarray(0, 1600), "application/vnd.ms-excel"), /dañado/],
      [file("nota.txt", "Hola,\nesto no es un extracto", "text/plain"), /No parece un export de movimientos/],
    ];
    for (const [f, msg] of cases) {
      await importFile(page, f);
      await expect(alertWith(page, msg)).toBeVisible();
      await closeAlert(page, msg);
    }
    // La app sigue usable después de todo eso
    await expect(page.getByText("¿Te cuadran las cuentas?")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("filas inválidas, valores extremos y caracteres de control: se informan y no rompen el diseño", async ({ page }) => {
    const long = "SUPERMERCADO ".repeat(30);
    const content = csv(
      csvRow({ transaction_id: "ok-1", name: long, amount: "-123456789012345", mcc_code: "5411" }),
      csvRow({ transaction_id: "ok-2", name: "EVIL‮RTL\u0000\u0007", amount: "-0.000000000001" }),
      csvRow({ transaction_id: "ok-3", name: "Emoji 💸 ñandú", amount: "999999999999999" , type: "TRANSFER_INBOUND"}),
      csvRow({ transaction_id: "bad id", amount: "-1" }),
      csvRow({ transaction_id: "bad-2", amount: "1e9" }),
      csvRow({ transaction_id: "bad-3", date: "2026-13-40" }),
      csvRow({ transaction_id: "ok-1" }),
      // Operaciones de bolsa gigantescas: estresan Cartera, el simulador y la Renta
      csvRow({
        transaction_id: "ok-4", category: "TRADING", type: "BUY", asset_class: "STOCK", name: long,
        symbol: "XX0000000099", shares: "1000000", price: "99999999", amount: "-99999999000000", fee: "-1",
      }),
      csvRow({
        transaction_id: "ok-5", category: "TRADING", type: "SELL", asset_class: "STOCK", name: long,
        symbol: "XX0000000099", shares: "500000", price: "199999999", amount: "99999999500000", fee: "-1",
        date: "2026-04-20", datetime: "2026-04-20T10:00:00Z",
      }),
    );
    await importFile(page, file("raro.csv", content));
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("5 movimientos nuevos");
    await expect(page.getByTestId("import-report")).toContainText("Filas que no se han podido leer");
    await dialog.getByText("Ver las filas ignoradas").click();
    await expect(dialog).toContainText("transaction_id no válido");
    await expect(dialog).toContainText("número no válido");
    await closeSheet(page);
    for (const tab of ["resumen", "movimientos", "cartera", "renta", "ajustes"] as const) {
      await goTab(page, tab);
      await noHorizontalOverflow(page);
    }
    await goTab(page, "movimientos");
    await expect(page.getByText("EVIL RTL")).toBeVisible(); // control y bidi eliminados
    // Con precio, la posición gigante y su simulación tampoco rompen nada
    await goTab(page, "cartera");
    await page.getByTestId("price-XX0000000099").fill("123456789.12");
    await page.getByTestId("position").filter({ hasText: "SUPERMERCADO" }).getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByTestId("sell-all")).toBeVisible();
    await noHorizontalOverflow(page);
    await page.getByTestId("simulate-XX0000000099").click();
    await expect(page.getByTestId("sell-result")).toBeVisible();
    await noHorizontalOverflow(page);
    await closeSheet(page);
    await goTab(page, "renta");
    await expect(page.getByTestId("tax-estimate")).toBeVisible();
    await noHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test("copias de seguridad manipuladas no entran y no tocan los datos actuales", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    await goTab(page, "ajustes");
    const evil = [
      "no es json",
      '{"version":2}',
      '{"version":1,"transactions":"x","rules":[],"prices":[],"settings":{}}',
      '{"version":1,"transactions":[{"id":"<x>"}],"rules":[],"prices":[],"settings":{"ownIbans":[],"ownNames":[]}}',
      '{"__proto__":{"polluted":true},"version":1,"transactions":[],"rules":[],"prices":[],"settings":{"ownIbans":"x"}}',
    ];
    for (const e of evil) {
      await page.getByTestId("backup-input").setInputFiles(file("copia.json", e, "application/json"));
      await expect(alertWith(page, /copia de seguridad|Versión de copia/i)).toBeVisible();
      await closeAlert(page, /copia de seguridad|Versión de copia/i);
    }
    expect(await page.evaluate(() => ({} as Record<string, unknown>).polluted)).toBeUndefined();
    await goTab(page, "movimientos");
    await page.getByTestId("month-select").selectOption("2026-01");
    await expect(page.getByTestId("tx-row").filter({ hasText: "MERCADONA" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("fallo de almacenamiento: se avisa y la pantalla no muestra datos sin guardar", async ({ page, context }) => {
    // Cualquier escritura en IndexedDB falla (disco lleno / modo restringido)
    await context.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
        if ((window as unknown as { __failWrites?: boolean }).__failWrites) throw new DOMException("QuotaExceededError", "QuotaExceededError");
        return put.apply(this, args);
      };
    });
    await page.reload();
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = true));
    await importFile(page, SAMPLE_CSV);
    await expect(alertWith(page, /No se pudo guardar/).first()).toBeVisible();
    await expect(page.getByText("¿Te cuadran las cuentas?")).toBeVisible(); // nada a medias en pantalla
    // Se recupera en cuanto el almacenamiento vuelve
    await page.evaluate(() => ((window as unknown as { __failWrites: boolean }).__failWrites = false));
    await importFile(page, SAMPLE_CSV);
    await expect(page.getByRole("dialog")).toContainText("16 movimientos nuevos");
    errors.length = 0; // los errores de consola de las escrituras fallidas son esperados
  });

  test("datos internos dañados: pantalla de error, sin pérdida silenciosa, y se puede empezar de cero", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    // Se corrompen las dos ranuras de datos directamente en IndexedDB
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const req = indexedDB.open("Disc");
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction("FileStorage", "readwrite");
            const store = tx.objectStore("FileStorage");
            const all = store.getAll();
            all.onsuccess = () => {
              for (const entry of all.result as { path: string; content?: string }[]) {
                if (/data-[ab]\.json$/.test(entry.path)) store.put({ ...entry, content: '{"seq":1,"data":{"version":1,"transactions":[{"id":"<roto>"}]}}' });
              }
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          };
          req.onerror = () => reject(req.error);
        }),
    );
    await page.reload();
    await expect(page.getByText("No se pueden leer tus datos guardados")).toBeVisible();
    await page.getByRole("button", { name: "Empezar de cero" }).click();
    await page.getByTestId("confirm-ok").click();
    await expect(page.getByText("¿Te cuadran las cuentas?")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("carreras: dobles pulsaciones y cambios simultáneos no pierden ni duplican nada", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    await goTab(page, "cartera");
    await page.getByTestId("price-US0000000001").fill("40");
    await page.getByTestId("price-US0000000002").fill("50");
    // Dos guardados en vuelo en el mismo tick: el candado del almacén los serializa y no se pierde ninguno.
    // (Dos click() simultáneos de Playwright no sirven: sus eventos de ratón se pisan y uno no llega a la app.)
    await page.evaluate(() => {
      for (const id of ["price-US0000000001", "price-US0000000002"]) {
        (document.querySelector(`[data-testid="${id}"]`) as HTMLInputElement).form!.requestSubmit();
      }
    });
    await expect(page.getByTestId("sell-all")).toContainText("298,00");
    // Doble pulsación sobre el mismo botón: exactamente las mismas escrituras que una pulsación simple
    await page.evaluate(() => {
      const w = window as unknown as { __puts: number };
      w.__puts = 0;
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
        w.__puts++;
        return put.apply(this, args);
      };
    });
    const puts = () => page.evaluate(() => (window as unknown as { __puts: number }).__puts);
    const acme = page.getByTestId("price-US0000000001");
    const saveAcme = page.getByTestId("position").filter({ hasText: "ACME" }).getByRole("button", { name: "Guardar" });
    await acme.fill("40");
    let before = await puts();
    await saveAcme.click();
    await expect(acme).toHaveValue("");
    await page.waitForTimeout(300);
    const single = (await puts()) - before;
    expect(single).toBeGreaterThan(0);
    await acme.fill("40");
    before = await puts();
    await saveAcme.dblclick();
    await expect(acme).toHaveValue("");
    await page.waitForTimeout(300);
    expect((await puts()) - before, "una doble pulsación no debe guardar dos veces").toBe(single);
    await expect(page.getByTestId("sell-all")).toContainText("298,00");
    await page.reload();
    await goTab(page, "cartera");
    await expect(page.getByTestId("sell-all")).toContainText("298,00");

    // Cambio rápido de pestañas: sin errores
    for (let i = 0; i < 30; i++) {
      await page.getByTestId(`tab-${["resumen", "movimientos", "cartera", "renta", "ajustes"][i % 5]}`).click({ delay: 0 });
    }
    // Importar el mismo CSV dos veces a la vez: entra una sola vez
    await goTab(page, "ajustes");
    const input = page.getByTestId("csv-input").first();
    await Promise.all([input.setInputFiles(SAMPLE_CSV), input.setInputFiles(SAMPLE_CSV)]);
    await expect(page.getByRole("dialog")).toContainText(/No había movimientos nuevos/);
    expect(errors).toEqual([]);
  });

  test("simulador con entradas extremas: errores claros, nunca bloqueos", async ({ page }) => {
    await importFile(page, SAMPLE_CSV);
    await closeSheet(page);
    await goTab(page, "cartera");
    await page.getByTestId("simulate-US0000000001").click();
    const price = page.getByTestId("sell-price");
    const shares = page.getByTestId("sell-shares");
    for (const [s, p, msg] of [
      ["1e3", "40", /Número de acciones no válido/],
      ["-1", "40", /Número de acciones no válido/],
      ["0", "40", /Número de acciones no válido/],
      ["", "-5", /Precio no válido/],
      ["", "abc", /Precio no válido/],
      ["", "１２", /Precio no válido/],
    ] as const) {
      await shares.fill(s);
      await price.fill(p);
      await expect(page.getByRole("dialog").getByRole("alert")).toContainText(msg);
    }
    await shares.fill("");
    await price.fill("999999999999999");
    await expect(page.getByTestId("sell-result")).toBeVisible();
    await page.getByTestId("sell-target").fill("999999999999999");
    await page.getByRole("dialog").getByRole("button", { name: "Calcular" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(/no se alcanza/);
    await noHorizontalOverflow(page);
    expect(errors).toEqual([]);
  });

  test("protección contra clickjacking: la app no se pinta dentro de un iframe", async ({ page, baseURL }) => {
    // Página de un "atacante" en otro origen que incrusta la app. Se sirve de verdad desde 127.0.0.1: una
    // página interceptada con page.route cuenta como red pública y Chrome (Local Network Access) le impide
    // incrustar localhost por su cuenta, lo que ocultaría si la defensa de la app funciona o no. Y desde la
    // propia app tampoco se puede probar: su CSP frame-src 'none' bloquea cualquier iframe.
    const server = createServer((_, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>evil</title><iframe id="f" src="${baseURL}" style="width:400px;height:300px"></iframe>`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      const frame = page.frameLocator("#f");
      await expect(frame.locator("body")).toContainText("no se puede abrir dentro de otra página");
      await expect(frame.getByText("¿Te cuadran las cuentas?")).toHaveCount(0);
    } finally {
      server.close();
    }
  });
});
