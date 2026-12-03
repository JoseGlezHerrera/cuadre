import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ImportError } from "../bytes";
import { decodeRk, readXls } from "../xls";
import { cfb, concat, encodeRk, workbookStream, xls, type WSheet } from "./xlsWriter";

const LONG = "Más datos ".repeat(30) + "€ fin " + "abc".repeat(40);
const SHEET: WSheet = {
  name: "Hoja ñ",
  rows: [
    [{ t: "sst", v: "Fecha" }, { t: "sst", v: "Concepto" }, { t: "sst", v: "Importe" }],
    [{ t: "number", v: 46356 }, { t: "sst", v: LONG, rich: true }, { t: "rk", v: -1234, mode: "int" }],
    [{ t: "rk", v: 46357, mode: "int" }, { t: "label", v: "Café € ☕" }, { t: "rk", v: -12.34, mode: "int100" }],
    [{ t: "formulaNum", v: 46358 }, { t: "formulaStr", v: "Fórmula ñ" }, { t: "rk", v: 0.5, mode: "float" }],
    [{ t: "bool", v: true }, { t: "formulaBool", v: false }, { t: "error" }],
    [null, { t: "sst", v: "日本語" + "x".repeat(50) }, { t: "number", v: -0.07 }],
  ],
  mulrkRow: { row: 7, col: 1, values: [1, -2, 3] },
};
const EXPECTED = [
  ["Fecha", "Concepto", "Importe"],
  [46356, LONG, -1234],
  [46357, "Café € ☕", -12.34],
  [46358, "Fórmula ñ", 0.5],
  [true, false], // el error (#DIV/0!) no es un valor: celda vacía
  [null, "日本語" + "x".repeat(50), -0.07],
  [],
  [null, 1, -2, 3],
];

const damaged = (bytes: Uint8Array) => expect(() => readXls(bytes)).toThrow(ImportError);

describe("lector de .xls (OLE2 + BIFF8)", () => {
  it("mini flujo (libros pequeños) con todos los tipos de celda", () => {
    const wb = readXls(xls([SHEET], { maxRecord: 40 }));
    expect(wb.sheets[0].name).toBe("Hoja ñ");
    expect(wb.sheets[0].rows).toEqual(EXPECTED);
    expect(wb.date1904).toBe(false);
  });

  it("flujo normal, fechas de 1904 y varias hojas (nombre con €, en 16 bits)", () => {
    const wb = readXls(xls([SHEET, { name: "Hoja €", rows: [[{ t: "sst", v: "otra" }]] }], { maxRecord: 37, padTo: 6000, date1904: true }));
    expect(wb.date1904).toBe(true);
    expect(wb.sheets.map((s) => s.name)).toEqual(["Hoja ñ", "Hoja €"]);
    expect(wb.sheets[0].rows).toEqual(EXPECTED);
    expect(wb.sheets[1].rows).toEqual([["otra"]]);
  });

  it("cadenas partidas entre registros CONTINUE, también cambiando de 8 a 16 bits", () => {
    for (const maxRecord of [24, 33, 64, 8224]) {
      for (const continueWide of [false, true]) {
        const wb = readXls(xls([SHEET], { maxRecord, continueWide }));
        expect(wb.sheets[0].rows[1][1]).toBe(LONG);
        expect(wb.sheets[0].rows[5][1]).toBe("日本語" + "x".repeat(50));
      }
    }
  });

  it("decodifica los valores RK", () => {
    for (const v of [0, 1, -1, 536870911, -536870912]) expect(decodeRk(encodeRk(v, "int"))).toBe(v);
    for (const v of [-12.34, 0.01, 1234567.89]) expect(decodeRk(encodeRk(v, "int100"))).toBeCloseTo(v, 10);
    for (const v of [0.5, -2.25, 1024]) expect(decodeRk(encodeRk(v, "float"))).toBe(v);
  });

  it("lee el ejemplo de CaixaBank generado con otra biblioteca (xlwt)", () => {
    const wb = readXls(new Uint8Array(readFileSync(join(__dirname, "fixtures", "caixabank-ejemplo.xls"))));
    const rows = wb.sheets[0].rows;
    expect(rows[0][0]).toMatch(/^Movimientos de la cuenta ES19 2100 9999/);
    expect(rows[2]).toEqual(["Fecha", "Fecha valor", "Movimiento", "Más datos", "Importe", "Saldo"]);
    expect(rows[3]).toEqual([46356, 46356, "RETENCION IRPF", null, -0.07, 2673.39]);
    expect(rows).toHaveLength(18);
  });

  describe("archivos dañados u hostiles: siempre un error claro, nunca un cuelgue", () => {
    const good = xls([SHEET], { maxRecord: 40 });

    it("firma incorrecta, archivo cortado o diminuto", () => {
      damaged(new Uint8Array(100));
      const wrongSig = good.slice();
      wrongSig[0] = 0;
      damaged(wrongSig);
      damaged(good.slice(0, 700));
    });

    it("cadena de sectores en bucle", () => {
      const loop = good.slice();
      const dv = new DataView(loop.buffer);
      const fatSector = dv.getUint32(76, true);
      const firstDir = dv.getUint32(48, true);
      // El sector del directorio apunta a sí mismo en la FAT
      dv.setUint32(512 + fatSector * 512 + firstDir * 4, firstDir, true);
      damaged(loop);
    });

    it("sin hoja de cálculo dentro, o de una versión de Excel anterior a 97", () => {
      expect(() => readXls(cfb(workbookStream([SHEET]), "Otra"))).toThrow(/ninguna hoja/);
      expect(() => readXls(xls([SHEET], { biffVersion: 0x0500 }))).toThrow(/muy antiguo/);
    });

    it("registros con longitudes imposibles o una SST que promete más cadenas de las que hay", () => {
      const stream = workbookStream([SHEET]);
      const cut = stream.slice();
      cut[stream.length - 2] = 0xff; // longitud del último registro mucho mayor que lo que queda
      cut[stream.length - 1] = 0x7f;
      damaged(cfb(cut));
      const sstAt = [...stream.keys()].find((i) => stream[i] === 0xfc && stream[i + 1] === 0x00)!;
      const lying = stream.slice();
      new DataView(lying.buffer).setUint32(sstAt + 8, 1_000_000, true); // cstUnique
      damaged(cfb(lying));
    });

    it("bytes cambiados al azar: o se lee o da ImportError (nunca otra excepción ni un cuelgue)", () => {
      let seed = 12345;
      const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
      const base = xls([SHEET], { maxRecord: 40, padTo: 5000 });
      for (let i = 0; i < 400; i++) {
        const b = base.slice();
        const flips = 1 + Math.floor(rand() * 8);
        for (let k = 0; k < flips; k++) b[Math.floor(rand() * b.length)] = Math.floor(rand() * 256);
        try {
          readXls(b);
        } catch (e) {
          expect(e, `iteración ${i}`).toBeInstanceOf(ImportError);
        }
      }
    });

    it("una celda suelta en la última columna de miles de filas no dispara la memoria", () => {
      const rows = Array.from({ length: 20_000 }, () => {
        const r: WSheet["rows"][number] = [];
        r[255] = { t: "number", v: 1 };
        return r;
      });
      expect(() => readXls(xls([{ name: "x", rows }]))).toThrow(/demasiado grande/);
    });

    it("sin registro de fin de hoja: se lee lo que hay", () => {
      const stream = workbookStream([{ name: "x", rows: [[{ t: "number", v: 1 }]] }]);
      expect(readXls(cfb(concat([stream.subarray(0, stream.length - 4)]))).sheets[0].rows).toEqual([[1]]);
    });
  });
});
