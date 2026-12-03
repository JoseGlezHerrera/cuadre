import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classify } from "../../categorize";
import { emptyData, type RawTx } from "../../types";
import { decodeText } from "../bytes";
import { caixabankPreset } from "../caixabank";
import { sniffDelimiter, tokenize } from "../csv";
import { analyzeFile } from "../index";
import type { Table } from "../types";
import type { Cell } from "../values";
import { readXls } from "../xls";

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, "fixtures", name)));
const xlsTable = (): Table => {
  const wb = readXls(fixture("caixabank-ejemplo.xls"));
  return { rows: wb.sheets[0].rows, format: "xls", date1904: wb.date1904 };
};
const csvTable = (): Table => {
  const { text } = decodeText(fixture("caixabank-ejemplo.csv"));
  return { rows: tokenize(text, sniffDelimiter(text)), format: "csv" };
};
const IBAN = "ES1921009999110000123456";
const byConcept = (rows: RawTx[], c: string) => rows.filter((r) => r.sourceType === c);

describe("CaixaBank", () => {
  it("se reconoce solo, en Excel y en CSV (Windows-1252, punto y coma, decimales con coma)", async () => {
    expect(caixabankPreset.detect(xlsTable())).toBeGreaterThanOrEqual(0.9);
    expect(caixabankPreset.detect(csvTable())).toBeGreaterThanOrEqual(0.9);
    const a = await analyzeFile({ name: "Movimientos_cuenta.xls", bytes: fixture("caixabank-ejemplo.xls") }, []);
    expect(a.kind === "parsed" && a.parse.importer).toBe("caixabank");
  });

  it("Excel y CSV dan exactamente los mismos movimientos (mismos ids: no se duplican entre sí)", () => {
    const x = caixabankPreset.parse(xlsTable());
    const c = caixabankPreset.parse(csvTable());
    expect(x.rows).toHaveLength(15);
    expect(x.invalidCount).toBe(0);
    expect(c.rows).toEqual(x.rows);
  });

  it("cuenta, IBAN propio, orden cronológico, saldo y operaciones", () => {
    const p = caixabankPreset.parse(xlsTable());
    expect(p.account).toBe("CaixaBank ···3456");
    expect(p.ownIbans).toEqual([IBAN]);
    expect(p.warnings).toEqual([]); // el saldo cuadra
    expect(p.rows.map((r) => r.ts)).toEqual([...p.rows.map((r) => r.ts)].sort());
    expect(p.rows[0]).toMatchObject({ date: "2026-11-02", amount: "1500", balance: "2750", op: "transfer_in" });
    expect(p.rows[p.rows.length - 1]).toMatchObject({ date: "2026-11-30", amount: "-0.07", balance: "2673.39", op: "withholding" });
    // Dos movimientos el mismo día conservan el orden del banco
    const amazon = p.rows.filter((r) => r.date === "2026-11-24");
    expect(amazon.map((r) => r.sourceType)).toEqual(["WWW.AMAZON", "DEVOLUCION WWW.AMAZON"]);
    expect(amazon[0].ts < amazon[1].ts).toBe(true);
    const ops = Object.fromEntries(p.rows.map((r) => [r.sourceType, r.op]));
    expect(ops).toMatchObject({
      "CRV*SUPERMERCADO EL PINO": "card",
      "RECIBO LUZ": "direct_debit",
      BIZUM: "transfer_out",
      "REINTEGRO CAJERO": "cash",
      "COMISION MANTENIMIENTO": "fee",
      "ABONO INTERESES": "interest",
      Tarjeta: "other",
    });
    expect(p.unknownTypes).toEqual(["Tarjeta"]);
  });

  it("nombres: el comercio sin prefijo del TPV; en transferencias y recibos, el ordenante o beneficiario", () => {
    const p = caixabankPreset.parse(xlsTable());
    expect(byConcept(p.rows, "CRV*FARMACIA CENTRAL")[0]).toMatchObject({ name: "FARMACIA CENTRAL", counterpartyName: "" });
    expect(byConcept(p.rows, "RECIBO LUZ")[0]).toMatchObject({ name: "ELECTRICA DEMO SA", counterpartyName: "ELECTRICA DEMO SA" });
    expect(byConcept(p.rows, "BIZUM")[0]).toMatchObject({ name: "PEDRO PEÑA PRUEBA", description: "BIZUM" });
    expect(byConcept(p.rows, "Tarjeta")[0]).toMatchObject({ name: "Tarjeta", description: "LAURA EJEMPLO PRUEBA" });
  });

  it("se categoriza sin código de comercio (por palabras clave)", () => {
    const p = caixabankPreset.parse(xlsTable());
    const s = emptyData().settings;
    const cat = (concept: string) => classify(byConcept(p.rows, concept)[0], s, []).category;
    expect(cat("CRV*SUPERMERCADO EL PINO")).toBe("Supermercado");
    expect(cat("CRV*FARMACIA CENTRAL")).toBe("Salud");
    expect(cat("NETFLIX.COM")).toBe("Suscripciones y digital");
    expect(cat("Glovo GLOVO TST1A")).toBe("Restauración");
    expect(cat("REINTEGRO CAJERO")).toBe("Efectivo");
    // La devolución resta del gasto de su categoría
    expect(classify(byConcept(p.rows, "DEVOLUCION WWW.AMAZON")[0], s, [])).toEqual({ kind: "gasto", category: "Compras" });
  });

  it("exports que se solapan: el mismo movimiento tiene el mismo id", () => {
    const t = xlsTable();
    const header = t.rows.slice(0, 3);
    const body = t.rows.slice(3); // del más reciente al más antiguo
    const first = caixabankPreset.parse({ ...t, rows: [...header, ...body.slice(5)] }); // hasta el 20/11
    const second = caixabankPreset.parse({ ...t, rows: [...header, ...body.slice(0, 7)] }); // desde el 18/11
    const ids = new Set(first.rows.map((r) => r.id));
    const repeated = second.rows.filter((r) => ids.has(r.id));
    expect(repeated.map((r) => r.date)).toEqual(["2026-11-18", "2026-11-20"]);
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(15);
  });

  it("archivo en orden ascendente: mismo resultado", () => {
    const t = xlsTable();
    const asc = caixabankPreset.parse({ ...t, rows: [...t.rows.slice(0, 3), ...t.rows.slice(3).reverse()] });
    expect(asc.rows).toEqual(caixabankPreset.parse(t).rows);
  });

  it("avisa si el saldo no cuadra (falta un movimiento) y si no trae el número de cuenta", () => {
    const t = xlsTable();
    const missing = caixabankPreset.parse({ ...t, rows: [...t.rows.slice(0, 3), ...t.rows.slice(3, 8), ...t.rows.slice(9)] });
    expect(missing.warnings.join(" ")).toMatch(/saldo no cuadra en 1 día/);
    const noTitle = caixabankPreset.parse({ ...t, rows: t.rows.slice(2) });
    expect(noTitle.account).toBe("CaixaBank");
    expect(noTitle.ownIbans).toEqual([]);
    expect(noTitle.warnings.join(" ")).toMatch(/no trae el número de cuenta/);
  });

  it("filas vacías, cortadas o con datos imposibles: se informa de cada una sin perder las demás", () => {
    const t = xlsTable();
    const rows: Cell[][] = [
      ...t.rows,
      [],
      [null, null, null, null, null, null],
      [46357, 46357, "SIN IMPORTE", null, null, 100],
      ["31/02/2026", null, "FECHA IMPOSIBLE", null, -1, 99],
      [46357, 46357, null, null, -1, 98],
      [46357, 46357, "IMPORTE RARO", null, "doce", 97],
    ];
    const p = caixabankPreset.parse({ ...t, rows });
    expect(p.rows).toHaveLength(15);
    expect(p.invalidCount).toBe(4);
    expect(p.invalid.map((i) => i.reason)).toEqual([
      "importe vacío",
      "fecha no válida: 31/02/2026",
      "movimiento sin concepto",
      "importe no válido: doce",
    ]);
    expect(p.invalid[0].line).toBe(t.rows.length + 3);
  });

  it("variante sin «Más datos» y con «Concepto»: se reconoce por el IBAN de CaixaBank del título", () => {
    const rows: Cell[][] = [
      [`Movimientos de la cuenta ${IBAN}`],
      ["Fecha", "Concepto", "Importe", "Saldo"],
      ["02/12/2026", "COMPRA EN MERCADONA", "-20,10", "100,00"],
      ["01/12/2026", "TRANSFERENCIA DE PRUEBA", "120,10", "120,10"],
    ];
    expect(caixabankPreset.detect({ rows, format: "csv" })).toBeGreaterThanOrEqual(0.9);
    const p = caixabankPreset.parse({ rows, format: "csv" });
    expect(p.rows.map((r) => [r.date, r.op, r.amount])).toEqual([
      ["2026-12-01", "transfer_in", "120.1"],
      ["2026-12-02", "card", "-20.1"],
    ]);
    // El mismo formato con el IBAN de otro banco no es CaixaBank
    const other = rows.map((r, i) => (i === 0 ? ["Movimientos de la cuenta ES9100491500051234567892"] : r));
    expect(caixabankPreset.detect({ rows: other, format: "csv" })).toBe(0);
  });
});
