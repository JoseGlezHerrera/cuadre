import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ImportProfile } from "../../types";
import { MAX_FILE_BYTES } from "../bytes";
import { analyzeFile, readTables } from "../index";
import { xls } from "./xlsWriter";

const enc = (s: string) => new TextEncoder().encode(s);
const file = (name: string, bytes: Uint8Array | string) => ({ name, bytes: typeof bytes === "string" ? enc(bytes) : bytes });
const TR = readFileSync(join(__dirname, "..", "..", "__tests__", "fixtures", "sample.csv"));
const CAIXA = readFileSync(join(__dirname, "fixtures", "caixabank-ejemplo.xls"));
const GENERIC = "Fecha;Concepto;Importe\n01/01/2026;Café;-1,20\n02/01/2026;Nómina;1.500,00";

describe("puerta de entrada: qué hacer con cada archivo", () => {
  it("Trade Republic y CaixaBank se reconocen solos", async () => {
    const tr = await analyzeFile(file("export.csv", new Uint8Array(TR)), []);
    expect(tr.kind === "parsed" && tr.parse.importer).toBe("tr");
    const cx = await analyzeFile(file("movimientos.xls", new Uint8Array(CAIXA)), []);
    expect(cx.kind === "parsed" && cx.parse.importer).toBe("caixabank");
  });

  it("la extensión da igual: manda el contenido", async () => {
    const a = await analyzeFile(file("export.txt", new Uint8Array(TR)), []);
    expect(a.kind === "parsed" && a.parse.importer).toBe("tr");
    const b = await analyzeFile(file("movimientos.csv", new Uint8Array(CAIXA)), []);
    expect(b.kind === "parsed" && b.parse.importer).toBe("caixabank");
  });

  it("un banco desconocido pide el mapeo de columnas, con una propuesta", async () => {
    const a = await analyzeFile(file("otro.csv", GENERIC), []);
    expect(a.kind).toBe("mapping");
    if (a.kind !== "mapping") return;
    expect(a.suggestion.columns).toMatchObject({ date: 0, description: 1, amount: 2 });
  });

  it("un formato guardado se usa directamente, y manda sobre los bancos conocidos", async () => {
    const a = await analyzeFile(file("otro.csv", GENERIC), []);
    if (a.kind !== "mapping") throw new Error("se esperaba mapeo");
    const s = a.suggestion;
    const profile: ImportProfile = {
      id: s.id,
      name: "Banco X",
      headerRow: s.headerRow,
      columns: s.columns,
      dateOrder: s.dateOrder,
      decimal: s.decimal,
      createdAt: "2026-12-01T00:00:00.000Z",
    };
    const b = await analyzeFile(file("otro-mes.csv", GENERIC.replace("Café", "Pan")), [profile]);
    expect(b.kind === "parsed" && b.profile?.name).toBe("Banco X");
    expect(b.kind === "parsed" && b.parse.rows).toHaveLength(2);
  });

  it("CSV en Windows-1252, en UTF-16 y con BOM", async () => {
    const latin = Uint8Array.from([...enc("Fecha;Concepto;Importe\n01/01/2026;Caf"), 0xe9, ...enc(";-1,20\n")]);
    const a = await analyzeFile(file("x.csv", latin), []);
    expect(a.kind === "mapping" && a.table.encoding).toBe("windows-1252");
    expect(a.kind === "mapping" && a.table.rows[1][1]).toBe("Café");
    const utf16 = new Uint8Array([0xff, 0xfe, ...[...GENERIC].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
    const b = await analyzeFile(file("x.csv", utf16), []);
    expect(b.kind === "mapping" && b.table.rows[2][1]).toBe("Nómina");
    const bom = await analyzeFile(file("x.csv", new Uint8Array([0xef, 0xbb, 0xbf, ...TR])), []);
    expect(bom.kind === "parsed" && bom.parse.importer).toBe("tr");
  });

  it("Excel con varias hojas: la del banco, aunque no sea la primera", async () => {
    const wb = xls([
      { name: "Portada", rows: [[{ t: "sst", v: "Informe" }]] },
      {
        name: "Datos",
        rows: [
          [{ t: "sst", v: "Fecha" }, { t: "sst", v: "Concepto" }, { t: "sst", v: "Importe" }],
          [{ t: "number", v: 46327 }, { t: "sst", v: "CAFE" }, { t: "number", v: -1.2 }],
        ],
      },
    ]);
    const a = await analyzeFile(file("libro.xls", wb), []);
    expect(a.kind === "mapping" && a.table.sheetName).toBe("Datos");
  });

  it.each([
    ["vacío", new Uint8Array(0), /vacío/],
    ["solo espacios", "   \n  ", /vacío/],
    ["más de 10 MB", new Uint8Array(MAX_FILE_BYTES + 1), /10 MB/],
    ["un PDF", "%PDF-1.7\n...", /PDF/],
    ["un .xlsx cortado", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), /dañado/],
    ["una imagen", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0, 0, 1, 2]), /No reconozco/],
    ["una web disfrazada de Excel", "<html><table><tr><td>1</td></tr></table></html>", /página web/],
    ["OFX", "OFXHEADER:100\nDATA:OFXSGML\n<OFX>", /OFX/],
    ["CAMT.053", '<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02">', /CAMT\.053/],
    ["texto sin movimientos", "Hola,\nesto es una nota\ncualquiera", /No parece un export de movimientos/],
    ["comillas sin cerrar", 'Fecha;Concepto\n"01/01/2026;Café', /Comillas sin cerrar/],
  ])("%s: mensaje claro", async (_, bytes, msg) => {
    await expect(analyzeFile(file("x", bytes), [])).rejects.toThrow(msg);
  });

  it("un Excel dañado da un error claro", async () => {
    const broken = new Uint8Array(CAIXA).slice(0, 1600);
    await expect(readTables(file("x.xls", broken))).rejects.toThrow(/dañado/);
  });
});
