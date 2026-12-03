import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importParsed } from "../../data";
import { emptyData } from "../../types";
import { decodeText } from "../bytes";
import { analyzeFile } from "../index";
import { n43Importer, parseN43 } from "../n43";

const FIXTURES = join(__dirname, "fixtures");
const N43 = readFileSync(join(FIXTURES, "caixabank-ejemplo.n43"));
const text = () => decodeText(new Uint8Array(N43)).text;
const IBAN = "ES1921009999110000123456";

// Constructor de registros con las posiciones del cuaderno, para los casos que no están en el fichero
const pad = (s: string, n: number) => s.padEnd(n, " ").slice(0, n);
const cents = (v: number) => String(Math.round(Math.abs(v) * 100)).padStart(14, "0");
const sign = (v: number) => (v < 0 ? "1" : "2");
const ymd = (iso: string) => iso.slice(2).replaceAll("-", "");
const r11 = (cta: string, opening: number, ent = "0049", ofi = "1500") =>
  `11${ent}${ofi}${cta}${ymd("2026-12-01")}${ymd("2026-12-31")}${sign(opening)}${cents(opening)}9783${pad("TITULAR", 26)}   `;
const r22 = (date: string, common: string, v: number) =>
  `22    0000${ymd(date)}${ymd(date)}${common}001${sign(v)}${cents(v)}${"0".repeat(22)}${" ".repeat(16)}`;
const r23 = (a: string, b = "") => `2301${pad(a, 38)}${pad(b, 38)}`;
const r33 = (cta: string, moves: number[], final: number, ent = "0049", ofi = "1500") => {
  const d = moves.filter((m) => m < 0);
  const h = moves.filter((m) => m >= 0);
  const total = (xs: number[]) => cents(xs.reduce((s, x) => s + Math.abs(x), 0));
  return `33${ent}${ofi}${cta}${String(d.length).padStart(5, "0")}${total(d)}${String(h.length).padStart(5, "0")}${total(h)}${sign(final)}${cents(final)}978    `;
};
const r88 = (n: number) => `88${"9".repeat(18)}${String(n).padStart(6, "0")}${" ".repeat(54)}`;
const file = (records: string[], end = true) => [...records, ...(end ? [r88(records.length)] : [])].join("\r\n");

const SANTANDER = [
  r11("1234567890", 100),
  r22("2026-12-02", "12", -20.5),
  r23("COMPRA TARJ. 5402XXXXXXXX1234 MERCADONA"),
  r22("2026-12-03", "04", 300),
  r23("TRANSFERENCIA DE ANA EJEMPLO"),
  r33("1234567890", [-20.5, 300], 379.5),
];

describe("Norma 43", () => {
  it("se reconoce por el contenido, no por la extensión", async () => {
    expect(n43Importer.detect(text())).toBeGreaterThanOrEqual(0.9);
    const a = await analyzeFile({ name: "extracto.txt", bytes: new Uint8Array(N43) }, []);
    expect(a.kind === "parsed" && a.parse.importer).toBe("n43");
    expect(n43Importer.detect("Fecha;Concepto;Importe\n11/12/2026;Café;-1")).toBe(0);
    expect(n43Importer.detect(`11${"0".repeat(78)}`)).toBe(0); // una sola línea no basta
    // Una línea dañada entre muchas buenas no impide reconocerlo (se avisa al importar)
    const lines = text().split("\r\n");
    lines.splice(5, 0, "línea rota");
    expect(n43Importer.detect(lines.join("\r\n"))).toBeGreaterThanOrEqual(0.9);
  });

  it("los mismos movimientos que el Excel del banco, con su saldo, y el IBAN reconstruido", async () => {
    const p = parseN43(text());
    expect(p.invalidCount).toBe(0);
    expect(p.warnings).toEqual([]);
    expect(p.account).toBe("CaixaBank ···3456");
    expect(p.ownIbans).toEqual([IBAN]);
    const xls = await analyzeFile({ name: "c.xls", bytes: new Uint8Array(readFileSync(join(FIXTURES, "caixabank-ejemplo.xls"))) }, []);
    if (xls.kind !== "parsed") throw new Error("se esperaba el Excel");
    const pick = (rows: typeof p.rows) => rows.map((r) => [r.date, r.amount, r.balance]);
    expect(pick(p.rows)).toEqual(pick(xls.parse.rows));
    expect(p.rows.map((r) => r.account)).toEqual(xls.parse.rows.map((r) => r.account));
  });

  it("concepto común → operación, y Latin-1 bien leído", () => {
    const p = parseN43(text());
    const op = (s: string) => p.rows.find((r) => r.name.includes(s) || r.description.includes(s))?.op;
    expect(op("SUPERMERCADO EL PINO")).toBe("card");
    expect(p.rows.find((r) => r.op === "card")?.name).toBe("SUPERMERCADO EL PINO");
    expect(op("RECIBO LUZ")).toBe("direct_debit");
    expect(op("BIZUM")).toBe("transfer_out");
    expect(op("EMPRESA EJEMPLO SL")).toBe("transfer_in");
    expect(op("REINTEGRO CAJERO")).toBe("cash");
    expect(op("ABONO INTERESES")).toBe("interest");
    expect(op("RETENCION IRPF")).toBe("withholding");
    expect(op("COMISION MANTENIMIENTO")).toBe("fee");
    expect(p.rows.some((r) => r.name === "BIZUM PEDRO PEÑA PRUEBA")).toBe(true);
  });

  it("CRLF, LF o sin espacios al final de cada registro: el mismo resultado", () => {
    const base = parseN43(text()).rows;
    expect(parseN43(text().replaceAll("\r\n", "\n")).rows).toEqual(base);
    expect(parseN43(text().replace(/ +\r\n/g, "\r\n")).rows).toEqual(base);
  });

  it("varias cuentas en un mismo fichero", () => {
    const caixa = text().split("\r\n").filter((l) => l && !l.startsWith("88"));
    const p = parseN43(file([...caixa, ...SANTANDER]));
    expect(p.warnings).toEqual([]);
    expect(p.account).toBe("CaixaBank ···3456, Santander ···7890");
    expect(p.ownIbans).toHaveLength(2);
    const santander = p.rows.filter((r) => r.account === "Santander ···7890");
    expect(santander.map((r) => [r.date, r.amount, r.balance, r.op])).toEqual([
      ["2026-12-02", "-20.5", "79.5", "card"],
      ["2026-12-03", "300", "379.5", "transfer_in"],
    ]);
  });

  it("si el saldo final no cuadra, avisa y no se inventa saldos", () => {
    const wrong = [...SANTANDER.slice(0, 5), r33("1234567890", [-20.5, 300], 400)];
    const p = parseN43(file(wrong));
    expect(p.warnings.join(" ")).toMatch(/Santander|···7890.*no cuadra|no cuadra/);
    expect(p.warnings.join(" ")).toMatch(/400\.00.*379\.50/);
    expect(p.rows.every((r) => r.balance === null)).toBe(true);
    expect(p.rows).toHaveLength(2); // se importan, pero avisando
  });

  it("archivo cortado: sin registro final de cuenta o sin fin de fichero", () => {
    expect(parseN43(file(SANTANDER.slice(0, 5), false)).warnings.join(" ")).toMatch(/falta el registro final \(33\)/);
    expect(parseN43(file(SANTANDER, false)).warnings.join(" ")).toMatch(/fin de fichero \(88\)/);
    const lying = [...SANTANDER, r88(99)].join("\n");
    expect(parseN43(lying).warnings.join(" ")).toMatch(/dice tener 99 registros y tiene 6/);
  });

  it("registros dañados: cada uno con su línea y su motivo, sin perder el resto", () => {
    const broken = [
      r11("1234567890", 100),
      r22("2026-12-02", "12", -20.5),
      r23("BIEN"),
      r22("2026-12-02", "12", -1).replace("261202261202", "261302261302"), // mes 13
      r23("SE DESCARTA CON SU MOVIMIENTO"),
      `22    0000261203261203120012${"X".repeat(14)}${"0".repeat(22)}${" ".repeat(16)}`, // importe no numérico
      "99 esto no es un registro",
      r22("2026-12-03", "04", 300),
      r33("1234567890", [-20.5, 300], 379.5),
    ];
    const p = parseN43(file(broken));
    expect(p.rows.map((r) => [r.date, r.amount, r.name])).toEqual([
      ["2026-12-02", "-20.5", "BIEN"],
      ["2026-12-03", "300", "Giros, transferencias, traspasos y cheques"],
    ]);
    expect(p.invalid.map((i) => i.line)).toEqual([4, 5, 6, 7]);
    expect(p.invalid[0].reason).toMatch(/fecha de operación no válida/);
    expect(p.invalid[1].reason).toMatch(/sin movimiento/);
    expect(p.invalid[3].reason).toMatch(/tipo de registro desconocido/);
    // Con líneas perdidas no se puede asegurar el saldo
    expect(p.rows.every((r) => r.balance === null)).toBe(true);
  });

  it("dos exports que se solapan no duplican nada, y Excel + Norma 43 del mismo periodo tampoco", async () => {
    const n43 = parseN43(text());
    const xls = await analyzeFile({ name: "c.xls", bytes: new Uint8Array(readFileSync(join(FIXTURES, "caixabank-ejemplo.xls"))) }, []);
    if (xls.kind !== "parsed") throw new Error("se esperaba el Excel");
    // Norma 43 dos veces (un mes y luego el mismo mes): nada nuevo
    const once = importParsed(emptyData(), n43).data;
    expect(importParsed(once, n43).inserted).toBe(0);
    // Excel y luego Norma 43 del mismo periodo, y al revés: nada nuevo
    expect(importParsed(importParsed(emptyData(), xls.parse).data, n43).inserted).toBe(0);
    expect(importParsed(once, xls.parse).inserted).toBe(0);
    // Excel de la primera mitad + Norma 43 del mes entero: solo entra la segunda mitad
    const firstHalf = { ...xls.parse, rows: xls.parse.rows.filter((r) => r.date <= "2026-11-15") };
    const after = importParsed(importParsed(emptyData(), firstHalf).data, n43);
    expect(after.inserted).toBe(n43.rows.filter((r) => r.date > "2026-11-15").length);
    expect(after.data.transactions).toHaveLength(15);
  });

  it("dos movimientos iguales el mismo día cuentan como dos, también entre formatos", () => {
    const two = [
      r11("1234567890", 10),
      r22("2026-12-02", "12", -1.2),
      r23("CAFETERIA"),
      r22("2026-12-02", "12", -1.2),
      r23("CAFETERIA"),
      r33("1234567890", [-1.2, -1.2], 7.6),
    ];
    const p = parseN43(file(two));
    expect(new Set(p.rows.map((r) => r.id)).size).toBe(2);
    const one = { ...p, rows: [p.rows[0]], source: "otro", importer: "otro" };
    // Ya había uno (de otro formato): del fichero con dos, entra solo el segundo
    const d = importParsed(emptyData(), { ...one, rows: [{ ...one.rows[0], id: "otro:1", source: "otro" }] }).data;
    expect(importParsed(d, p).inserted).toBe(1);
  });
});
