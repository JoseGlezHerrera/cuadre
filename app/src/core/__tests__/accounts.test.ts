import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { accountStatuses } from "../accounts";
import { importParsed } from "../data";
import { parseWithProfile } from "../import/generic";
import { analyzeFile } from "../import/index";
import { parseN43 } from "../import/n43";
import { parseTrCsv } from "../import/tr";
import type { ImportParse, Table } from "../import/types";
import { emptyData, type AppData, type ImportProfile } from "../types";

const FIX = join(__dirname, "..", "import", "__tests__", "fixtures");
const bytes = (name: string) => new Uint8Array(readFileSync(join(FIX, name)));
const parsed = async (name: string) => {
  const a = await analyzeFile({ name, bytes: bytes(name) }, []);
  if (a.kind !== "parsed") throw new Error("se esperaba un banco conocido");
  return a.parse;
};
const only = (p: ImportParse, keep: (date: string) => boolean): ImportParse => ({ ...p, rows: p.rows.filter((r) => keep(r.date)) });
const load = (...ps: ImportParse[]) => ps.reduce<AppData>((d, p) => importParsed(d, p).data, emptyData());
const status = (d: AppData, account: string) => accountStatuses(d.transactions).find((s) => s.account === account)!;

describe("estado de cada cuenta", () => {
  it("al día hasta el último movimiento, con el número de movimientos", async () => {
    const s = status(load(await parsed("caixabank-ejemplo.xls")), "CaixaBank ···3456");
    expect(s).toMatchObject({ firstDate: "2026-11-02", lastDate: "2026-11-30", count: 15, withBalance: true, gaps: [] });
  });

  it("detecta el hueco entre dos importaciones por el saldo, y desaparece al importar lo que faltaba", async () => {
    const all = await parsed("caixabank-ejemplo.xls");
    const d = load(only(all, (x) => x <= "2026-11-12"), only(all, (x) => x >= "2026-11-20"));
    expect(status(d, "CaixaBank ···3456").gaps).toEqual([{ after: "2026-11-12", before: "2026-11-20" }]);
    const fixed = importParsed(d, all);
    expect(fixed.inserted).toBe(2); // los dos que faltaban (15 y 18 de noviembre)
    expect(status(fixed.data, "CaixaBank ···3456")).toMatchObject({ count: 15, gaps: [] });
  });

  it("Norma 43 también: el saldo se calcula desde el saldo inicial del fichero", async () => {
    const n43 = parseN43(new TextDecoder("latin1").decode(bytes("caixabank-ejemplo.n43")));
    const d = load(only(n43, (x) => x <= "2026-11-10"), only(n43, (x) => x >= "2026-11-24"));
    expect(status(d, "CaixaBank ···3456").gaps).toEqual([{ after: "2026-11-10", before: "2026-11-24" }]);
  });

  it("sin saldo (Trade Republic, o un CSV sin columna de saldo) no se inventa ningún hueco", () => {
    const tr = parseTrCsv(readFileSync(join(__dirname, "fixtures", "sample.csv"), "utf8"));
    const d = load(only(tr, (x) => x < "2026-02-01"), only(tr, (x) => x >= "2026-04-01"));
    const s = status(d, "Trade Republic");
    expect(s.withBalance).toBe(false);
    expect(s.gaps).toEqual([]);
  });

  it("los días sin saldo suman y la comprobación sigue en el siguiente que lo trae", async () => {
    const all = await parsed("caixabank-ejemplo.xls");
    const noBalanceMiddle = { ...all, rows: all.rows.map((r) => (r.date === "2026-11-15" ? { ...r, balance: null } : r)) };
    expect(status(load(noBalanceMiddle), "CaixaBank ···3456").gaps).toEqual([]);
  });

  it("varias cuentas: primero la más reciente", async () => {
    const tr = parseTrCsv(readFileSync(join(__dirname, "fixtures", "sample.csv"), "utf8"));
    const d = load(tr, await parsed("caixabank-ejemplo.xls"));
    expect(accountStatuses(d.transactions).map((s) => s.account)).toEqual(["CaixaBank ···3456", "Trade Republic"]);
  });
});

describe("reimportar tramos que se solapan no duplica nada", () => {
  it("CaixaBank, Norma 43 y el mismo extracto en los dos formatos", async () => {
    const xls = await parsed("caixabank-ejemplo.xls");
    const n43 = parseN43(new TextDecoder("latin1").decode(bytes("caixabank-ejemplo.n43")));
    const d = load(only(xls, (x) => x <= "2026-11-20"), only(xls, (x) => x >= "2026-11-15"), only(n43, (x) => x >= "2026-11-10"));
    expect(status(d, "CaixaBank ···3456")).toMatchObject({ count: 15, gaps: [] });
  });

  it("Excel de un banco cualquiera con su formato guardado (.xlsx): dos meses que se solapan", async () => {
    const a = await analyzeFile({ name: "b.xlsx", bytes: bytes("banco-ejemplo.xlsx") }, []);
    if (a.kind !== "mapping") throw new Error("se esperaba el mapeo");
    const s = a.suggestion;
    const profile: ImportProfile = { id: s.id, name: "Banco ejemplo", headerRow: s.headerRow, columns: s.columns, dateOrder: s.dateOrder, decimal: s.decimal, createdAt: "2026-12-03T00:00:00.000Z" };
    const head = a.table.rows.slice(0, s.headerRow + 1);
    const body = a.table.rows.slice(s.headerRow + 1); // del más reciente al más antiguo
    const part = (rows: Table["rows"]) => parseWithProfile({ ...a.table, rows: [...head, ...rows] }, profile, s.headerRow);
    const d = load(part(body.slice(3)), part(body.slice(0, 5)));
    expect(status(d, "Banco ejemplo")).toMatchObject({ count: 7, gaps: [] });
  });
});
