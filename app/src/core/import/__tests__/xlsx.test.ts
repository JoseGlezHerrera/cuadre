import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ImportError } from "../bytes";
import { parseWithProfile } from "../generic";
import { analyzeFile } from "../index";
import { readXls } from "../xls";
import { isDateFormat, readXlsx } from "../xlsx";
import { scanXml } from "../xml";
import { cfb, workbookStream } from "./xlsWriter";
import { deflate, sheetXml, xlsx, xlsxEntries, zip } from "./xlsxWriter";

const FIXTURE = new Uint8Array(readFileSync(join(__dirname, "fixtures", "banco-ejemplo.xlsx")));
const damaged = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(ImportError);
const v = (ref: string, val: string, attrs = "") => `<c r="${ref}"${attrs}><v>${val}</v></c>`;

describe("Excel moderno (.xlsx)", () => {
  it("lee el ejemplo escrito con otra biblioteca (xlsxwriter): fechas, fórmulas con su valor y textos", async () => {
    const wb = await readXlsx(FIXTURE);
    expect(wb.sheets.map((s) => s.name)).toEqual(["Movimientos", "Información"]);
    const rows = wb.sheets[0].rows;
    expect(rows[0]).toEqual(["Movimientos de la cuenta"]);
    expect(rows[4]).toEqual(["Fecha operación", "Fecha valor", "Concepto", "Importe", "Saldo"]);
    // Fecha con formato de fecha → «AAAA-MM-DD»; saldo de una fórmula → el valor que guardó el programa
    expect(rows[5]).toEqual(["2026-11-20", "2026-11-20", "COMISION DE MANTENIMIENTO", -2, 2403.35]);
    expect(rows[7][3]).toBe("−45,00 €"); // importe escrito como texto
    expect(rows).toHaveLength(12);
  });

  it("pasa por el mismo flujo que un CSV: propone bien las columnas y salen los movimientos del banco", async () => {
    const a = await analyzeFile({ name: "Movimientos.xlsx", bytes: FIXTURE }, []);
    if (a.kind !== "mapping") throw new Error("se esperaba el mapeo de un banco desconocido");
    expect(a.table.sheetName).toBe("Movimientos");
    const s = a.suggestion;
    expect(s.headerRow).toBe(4);
    expect(s.columns).toEqual({ date: 0, description: 2, amount: 3, debit: null, credit: null, balance: 4, currency: null });
    // Sin tocar nada del mapeo propuesto
    const p = parseWithProfile(a.table, { id: s.id, name: "Mi banco", headerRow: s.headerRow, columns: s.columns, dateOrder: s.dateOrder, decimal: s.decimal, createdAt: "2026-12-03T00:00:00.000Z" }, s.headerRow);
    expect(p.invalidCount).toBe(0);
    expect(p.warnings).toEqual([]); // el saldo cuadra día a día
    expect(p.rows.map((r) => [r.date, r.amount, r.balance, r.op])).toEqual([
      ["2026-11-03", "-3.4", "846.6", "card"],
      ["2026-11-04", "-25", "821.6", "transfer_out"],
      ["2026-11-05", "1720.5", "2542.1", "transfer_in"],
      ["2026-11-05", "-31.75", "2510.35", "direct_debit"],
      ["2026-11-09", "-45", "2465.35", "card"],
      ["2026-11-12", "-60", "2405.35", "cash"],
      ["2026-11-20", "-2", "2403.35", "fee"],
    ]);
    expect(p.rows.filter((r) => r.op === "card").map((r) => r.name)).toEqual(["PANADERIA DEMO, MADRID", "GASOLINERA DEMO, TELDE"]);
  });

  it("textos compartidos (con formato y fonética), en línea, fórmulas, booleanos, errores y celdas sin referencia", async () => {
    const sst = `<sst xmlns="x"><si><t>Hola</t></si><si><r><t>Caf</t></r><r><rPr><b/></rPr><t xml:space="preserve">é &amp; té</t></r><rPh><t>カフェ</t></rPh></si></sst>`;
    const sheet = sheetXml([
      [v("A1", "0", ' t="s"'), v("B1", "1", ' t="s"'), '<c r="C1" t="inlineStr"><is><t>En línea &lt;3</t></is></c>'],
      ['<c r="A2" t="str"><f>A1&amp;"!"</f><v>Hola!</v></c>', v("B2", "1", ' t="b"'), v("C2", "#DIV/0!", ' t="e"')],
      ["<c><v>1</v></c>", "<c><v>2.5</v></c>", '<c t="d"><v>2026-11-30T10:00:00</v></c>'],
      [v("XFD4", "9"), v("B4", "")],
    ]);
    const wb = await readXlsx(xlsx({ sheets: [{ name: "H", xml: sheet }], sharedStrings: sst }));
    expect(wb.sheets[0].rows).toEqual([
      ["Hola", "Café & té", "En línea <3"],
      ["Hola!", true],
      [1, 2.5, "2026-11-30"],
    ]);
  });

  it("fechas: formatos predefinidos y propios, y sistema de 1904", async () => {
    const styles = `<styleSheet><numFmts count="2"><numFmt numFmtId="164" formatCode="[$-es-ES]d\\ mmmm\\ yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`;
    const sheet = sheetXml([[v("A1", "46356", ' s="1"'), v("B1", "46356", ' s="2"'), v("C1", "46356", ' s="3"'), v("D1", "46356")]]);
    const wb = await readXlsx(xlsx({ sheets: [{ name: "H", xml: sheet }], styles }));
    expect(wb.sheets[0].rows[0]).toEqual(["2026-11-30", "2026-11-30", 46356, 46356]);
    const w1904 = await readXlsx(xlsx({ sheets: [{ name: "H", xml: sheet }], styles, workbookPr: '<workbookPr date1904="1"/>' }));
    expect(w1904.date1904).toBe(true);
    expect(w1904.sheets[0].rows[0][0]).toBe("2030-12-01");
    expect(isDateFormat("dd/mm/yyyy")).toBe(true);
    expect(isDateFormat('#,##0.00 "días"')).toBe(false); // la «d» va entre comillas
    expect(isDateFormat("General")).toBe(false);
    expect(isDateFormat("[Red]0.00")).toBe(false);
  });

  it("con prefijo de espacio de nombres en los elementos (x:row, x:c...)", async () => {
    const wb = await readXlsx(xlsx({ prefix: "x:", sheets: [{ name: "H", xml: sheetXml([['<x:c r="A1"><x:v>7</x:v></x:c>']], "x:") }] }));
    expect(wb.sheets[0].rows).toEqual([[7]]);
  });

  it("comprimido con deflate, como lo guarda Excel", async () => {
    const entries = xlsxEntries({ sheets: [{ name: "H", xml: sheetXml([[v("A1", "42")]]) }] });
    const deflated = await Promise.all(entries.map(async (e) => ({ name: e.name, data: "", deflated: await deflate(e.data) })));
    expect((await readXlsx(zip(deflated))).sheets[0].rows).toEqual([[42]]);
  });

  describe("archivos hostiles o raros: siempre un mensaje claro", () => {
    const ok = xlsx({ sheets: [{ name: "H", xml: sheetXml([[v("A1", "1")]]) }] });

    it("con contraseña (ZIP cifrado, .xlsx cifrado de Office o .xls con FILEPASS)", async () => {
      await expect(readXlsx(xlsx({ sheets: [{ name: "H", xml: sheetXml([]) }] }, { encrypted: true }))).rejects.toThrow(/contraseña/);
      expect(() => readXls(cfb(new Uint8Array(5000), "EncryptedPackage"))).toThrow(/contraseña/);
      const stream = workbookStream([{ name: "x", rows: [[{ t: "number", v: 1 }]] }]);
      const withPass = new Uint8Array([...stream.subarray(0, 20), 0x2f, 0x00, 0x00, 0x00, ...stream.subarray(20)]);
      expect(() => readXls(cfb(withPass))).toThrow(/contraseña/);
    });

    it("bomba ZIP: se corta al descomprimir, aunque diga que es pequeña", async () => {
      const bomb = await deflate(new Uint8Array(70 * 1024 * 1024));
      const lying = { ...bomb!, size: 10 };
      const entries = xlsxEntries({ sheets: [{ name: "H", xml: "" }] }).map((e) =>
        e.name.endsWith("sheet1.xml") ? { name: e.name, data: "", deflated: lying } : e,
      );
      await expect(readXlsx(zip(entries))).rejects.toThrow(/demasiado/);
    });

    it("CRC incorrecto, ZIP cortado o sin directorio", async () => {
      await damaged(readXlsx(xlsx({ sheets: [{ name: "H", xml: sheetXml([[v("A1", "1")]]) }] }, { badCrc: true })));
      await damaged(readXlsx(ok.slice(0, ok.length - 30)));
      await damaged(readXlsx(ok.slice(0, 200)));
    });

    it("ODS, Word o un ZIP cualquiera", async () => {
      await expect(readXlsx(zip([{ name: "mimetype", data: "application/vnd.oasis.opendocument.spreadsheet" }]))).rejects.toThrow(/LibreOffice/);
      await expect(readXlsx(zip([{ name: "foto.jpg", data: "x" }]))).rejects.toThrow(/comprimido/);
      const docx = zip([{ name: "[Content_Types].xml", data: "<Types><Override ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>" }]);
      await expect(readXlsx(docx)).rejects.toThrow(/no una hoja de cálculo/);
    });

    it("DOCTYPE (entidades externas o «billion laughs»): rechazado sin expandir nada", async () => {
      const evil = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;">]><worksheet><sheetData><row><c><v>&lol2;</v></c></row></sheetData></worksheet>`;
      await damaged(readXlsx(xlsx({ sheets: [{ name: "H", xml: evil }] })));
      expect(() => scanXml("<a><b>sin cerrar", { open() {} })).not.toThrow();
      expect(() => scanXml('<a href="x', {})).toThrow(ImportError);
    });

    it("celdas sueltas lejos para disparar la memoria: límite", async () => {
      const rows = Array.from({ length: 20_000 }, (_, r) => [v(`IV${r + 1}`, "1")]);
      await expect(readXlsx(xlsx({ sheets: [{ name: "H", xml: sheetXml(rows) }] }))).rejects.toThrow(/demasiado grande/);
    });

    it("bytes cambiados al azar: o se lee o da ImportError (nunca otra excepción)", async () => {
      let seed = 4242;
      const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
      const base = xlsx({ sheets: [{ name: "H", xml: sheetXml([[v("A1", "1"), '<c r="B1" t="inlineStr"><is><t>x</t></is></c>']]) }] });
      for (let i = 0; i < 300; i++) {
        const b = base.slice();
        for (let k = 0; k < 1 + Math.floor(rand() * 6); k++) b[Math.floor(rand() * b.length)] = Math.floor(rand() * 256);
        try {
          await readXlsx(b);
        } catch (e) {
          expect(e, `iteración ${i}`).toBeInstanceOf(ImportError);
        }
      }
    });
  });
});
