import { describe, expect, it } from "vitest";
import type { ImportProfile } from "../../types";
import { findHeaderRow, findProfile, formatId, parseWithProfile, suggestMapping } from "../generic";
import type { Table } from "../types";
import type { Cell } from "../values";

const table = (rows: Cell[][], format: Table["format"] = "csv"): Table => ({ rows, format });
const profileFrom = (t: Table, over: Partial<ImportProfile> = {}): ImportProfile => {
  const s = suggestMapping(t);
  return {
    id: s.id,
    name: "Mi banco",
    headerRow: s.headerRow,
    columns: s.columns,
    dateOrder: s.dateOrder,
    decimal: s.decimal,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...over,
  };
};

// Un banco español cualquiera (inventado): títulos encima, cargos y abonos en columnas separadas
const SPANISH = table([
  ["Banco Inventado - Extracto de movimientos"],
  ["Desde:", "01/11/2026", "Hasta:", "30/11/2026"],
  [],
  ["F. Operación", "F. Valor", "Concepto", "Cargo", "Abono", "Saldo"],
  ["03/11/2026", "03/11/2026", "COMPRA TARJ. 1234XXXXXXXX5678 MERCADONA", "54,37", "", "1.195,63"],
  ["02/11/2026", "02/11/2026", "TRANSFERENCIA NOMINA EMPRESA", "", "1.500,00", "1.250,00"],
  ["", "", "Saldo final", "", "", "1.195,63"],
]);

// Un neobanco (inventado): inglés, decimales con punto, fechas año-mes-día con hora, moneda
const ENGLISH = table([
  ["Started Date", "Description", "Amount", "Currency", "Balance"],
  ["2026-11-01 10:15:00", "Coffee Shop", "-3.50", "EUR", "96.50"],
  ["2026-11-02 09:00:00", "Top-up", "50.00", "EUR", "146.50"],
  ["2026-11-03 18:20:00", "Hotel Lisboa", "-80.25", "USD", "66.25"],
]);

describe("propuesta de mapeo", () => {
  it("encuentra la cabecera debajo de los títulos y propone las columnas por su nombre", () => {
    expect(findHeaderRow(SPANISH)).toBe(3);
    const s = suggestMapping(SPANISH);
    expect(s.headerRow).toBe(3);
    expect(s.columns).toEqual({ date: 0, description: 2, amount: null, debit: 3, credit: 4, balance: 5, currency: null });
    expect(s.dateOrder).toBe("dmy");
    expect(s.decimal).toBe(",");
    expect(s.headers).toEqual(["F. Operación", "F. Valor", "Concepto", "Cargo", "Abono", "Saldo"]);
  });

  it("cabeceras en inglés, decimales con punto y fecha año-mes-día", () => {
    const s = suggestMapping(ENGLISH);
    expect(s.columns).toEqual({ date: 0, description: 1, amount: 2, debit: null, credit: null, balance: 4, currency: 3 });
    expect(s.dateOrder).toBe("ymd");
    expect(s.decimal).toBe(".");
  });

  it("sin cabecera: por el contenido (fecha, importe con negativos y el texto más largo)", () => {
    const t = table([
      ["01/11/2026", "CAFETERIA CENTRAL", "-2,40", "97,60"],
      ["02/11/2026", "BIZUM DE ANA", "10,00", "107,60"],
    ]);
    const s = suggestMapping(t);
    expect(s.headerRow).toBe(-1);
    expect(s.columns.date).toBe(0);
    expect(s.columns.description).toBe(1);
    expect(s.columns.amount).toBe(2);
    expect(s.headers).toEqual(["Columna 1", "Columna 2", "Columna 3", "Columna 4"]);
  });
});

describe("importar con un mapeo", () => {
  it("cargos y abonos, saldo, y la fila de «Saldo final» no cuenta como error", () => {
    const p = parseWithProfile(SPANISH, profileFrom(SPANISH), 3);
    expect(p.invalidCount).toBe(0);
    expect(p.rows.map((r) => [r.date, r.amount, r.balance, r.op, r.name])).toEqual([
      ["2026-11-02", "1500", "1250", "transfer_in", "TRANSFERENCIA NOMINA EMPRESA"],
      ["2026-11-03", "-54.37", "1195.63", "card", "MERCADONA"],
    ]);
    expect(p.account).toBe("Mi banco");
    expect(p.warnings).toEqual([]);
  });

  it("monedas distintas del euro: aviso", () => {
    const p = parseWithProfile(ENGLISH, profileFrom(ENGLISH), 0);
    expect(p.rows.map((r) => r.currency)).toEqual(["EUR", "EUR", "USD"]);
    expect(p.warnings.join(" ")).toMatch(/USD/);
  });

  it("filas dañadas: cada una con su motivo, sin perder el resto", () => {
    const t = table([
      ["Fecha", "Concepto", "Importe"],
      ["01/11/2026", "OK", "-1,00"],
      ["32/11/2026", "FECHA MALA", "-1,00"],
      ["02/11/2026", "IMPORTE MALO", "uno"],
      ["03/11/2026", "", "-2,00"],
      ["solo una celda"],
      [],
    ]);
    const p = parseWithProfile(t, profileFrom(t), 0);
    expect(p.rows.map((r) => r.name)).toEqual(["OK", "Sin concepto"]);
    expect(p.invalid).toEqual([
      { line: 3, reason: "fecha no válida: 32/11/2026" },
      { line: 4, reason: "importe no válido: uno" },
    ]);
  });

  it("dos movimientos idénticos el mismo día son dos movimientos; reimportar no duplica", () => {
    const t = table([
      ["Fecha", "Concepto", "Importe"],
      ["01/11/2026", "CAFE", "-1,20"],
      ["01/11/2026", "CAFE", "-1,20"],
    ]);
    const prof = profileFrom(t);
    const a = parseWithProfile(t, prof, 0);
    const b = parseWithProfile(t, { ...prof, name: "Otro nombre" }, 0);
    expect(new Set(a.rows.map((r) => r.id)).size).toBe(2);
    // El id no depende del nombre que le pongas a la cuenta
    expect(b.rows.map((r) => r.id)).toEqual(a.rows.map((r) => r.id));
  });

  it("formato de fecha y decimales elegidos a mano", () => {
    const t = table([
      ["Date", "Memo", "Amount"],
      ["11/03/2026", "X", "1,234.50"],
    ]);
    const p = parseWithProfile(t, profileFrom(t, { dateOrder: "mdy", decimal: "." }), 0);
    expect(p.rows[0]).toMatchObject({ date: "2026-11-03", amount: "1234.5" });
    // Con el separador equivocado, la fila no se lee mal en silencio: se rechaza
    const wrong = parseWithProfile(t, profileFrom(t, { dateOrder: "mdy", decimal: "," }), 0);
    expect(wrong.rows).toEqual([]);
    expect(wrong.invalid[0].reason).toMatch(/importe no válido/);
  });

  it("Excel: fechas serie y números", () => {
    const t = table(
      [
        ["Fecha", "Concepto", "Importe"],
        [46327, "RECIBO GAS", -40.5],
      ],
      "xls",
    );
    expect(parseWithProfile(t, profileFrom(t), 0).rows[0]).toMatchObject({ date: "2026-11-01", amount: "-40.5", op: "direct_debit" });
  });
});

describe("formatos guardados", () => {
  it("se reconocen por la cabecera aunque el banco añada títulos encima", () => {
    const prof = profileFrom(ENGLISH);
    const moved = table([["Statement"], ["Account: demo"], ...ENGLISH.rows]);
    expect(formatId(moved, 2)).toBe(prof.id);
    expect(findProfile(moved, [prof])).toEqual({ profile: prof, headerRow: 2 });
    expect(findProfile(SPANISH, [prof])).toBeNull();
  });

  it("sin cabecera: por la forma de las filas", () => {
    const t = table([["01/11/2026", "CAFETERIA", "-2,40"]]);
    const prof = profileFrom(t);
    expect(prof.headerRow).toBe(-1);
    expect(findProfile(table([["05/12/2026", "OTRA COSA", "10,00"]]), [prof])?.headerRow).toBe(-1);
    expect(findProfile(table([["05/12/2026", "-2,40", "OTRA COSA"]]), [prof])).toBeNull();
  });
});
