import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { accountStatuses } from "../../accounts";
import { classify } from "../../categorize";
import { importParsed } from "../../data";
import { cashDelta } from "../../money";
import { emptyData } from "../../types";
import { sniffDelimiter, tokenize } from "../csv";
import { analyzeFile } from "../index";
import { n26Preset } from "../n26";
import { revolutPreset } from "../revolut";
import type { Table } from "../types";

const FIX = join(__dirname, "fixtures");
const text = (name: string) => readFileSync(join(FIX, name), "utf8");
const table = (csv: string): Table => ({ rows: tokenize(csv, sniffDelimiter(csv)), format: "csv" });
const settings = emptyData().settings;

describe("Revolut", () => {
  const p = () => revolutPreset.parse(table(text("revolut-ejemplo.csv")));

  it("se reconoce solo, sin mapear columnas", async () => {
    const a = await analyzeFile({ name: "account-statement.csv", bytes: readFileSync(join(FIX, "revolut-ejemplo.csv")) }, []);
    expect(a.kind === "parsed" && a.parse.importer).toBe("revolut");
    expect(n26Preset.detect(table(text("revolut-ejemplo.csv")))).toBe(0);
  });

  it("solo las completadas, con la comisión aparte y el saldo que cuadra", () => {
    const r = p();
    expect(r.invalidCount).toBe(0);
    expect(r.rows).toHaveLength(9); // 11 filas: una pendiente y una revertida no cuentan
    expect(r.warnings).toEqual(["No se importan 2 movimientos sin completar (reverted, pending): solo cuentan los completados."]);
    const atm = r.rows.find((x) => x.sourceType === "ATM")!;
    expect(atm).toMatchObject({ amount: "-50", fee: "-1", balance: "111.56", op: "cash" });
    expect(cashDelta(atm).toFixed()).toBe("-51");
    // Fecha y hora de cuando se completó (no de cuando se pagó)
    expect(r.rows.find((x) => x.name === "Netflix")).toMatchObject({ date: "2026-11-05", ts: "2026-11-05T07:30:00.000Z" });
    const s = accountStatuses(importParsed(emptyData(), r).data.transactions)[0];
    expect(s).toMatchObject({ account: "Revolut", lastDate: "2026-11-20", withBalance: true, gaps: [] });
  });

  it("tipos → operación, y nombres limpios", () => {
    const op = (type: string) => p().rows.filter((x) => x.sourceType === type).map((x) => x.op);
    expect(op("CARD_PAYMENT")).toEqual(["card", "card"]);
    expect(op("CARD_REFUND")).toEqual(["card"]);
    expect(op("TOPUP")).toEqual(["transfer_in"]);
    expect(op("FEE")).toEqual(["fee"]);
    const r = p();
    expect(r.rows.find((x) => x.sourceType === "EXCHANGE")).toMatchObject({ name: "Cambio de divisa", description: "Exchanged to USD", op: "transfer_out", fee: "-0.2" });
    expect(r.rows.find((x) => x.description === "" && x.name === "To LAURA EJEMPLO PRUEBA")?.counterpartyName).toBe("LAURA EJEMPLO PRUEBA");
    expect(r.rows.find((x) => x.name === "Transfer from EMPRESA EJEMPLO, SL")?.counterpartyName).toBe("EMPRESA EJEMPLO, SL");
    expect(classify(r.rows.find((x) => x.name === "Netflix")!, settings, [])).toEqual({ kind: "gasto", category: "Suscripciones y digital" });
  });

  it("otras divisas no se importan (Cuadre trabaja en euros) y se avisa; los productos son cuentas aparte", () => {
    const csv = [
      "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance",
      "CARD_PAYMENT,Current,2026-11-02 10:00:00,2026-11-02 10:00:00,Shop NYC,-12.00,0.00,USD,COMPLETED,88.00",
      "CARD_PAYMENT,Current,2026-11-03 10:00:00,2026-11-03 10:00:00,Bar,-3.00,0.00,EUR,COMPLETED,97.00",
      "TRANSFER,Savings,2026-11-04 10:00:00,2026-11-04 10:00:00,To pocket,-10.00,0.00,EUR,COMPLETED,87.00",
    ].join("\n");
    const r = revolutPreset.parse(table(csv));
    expect(r.rows.map((x) => [x.account, x.amount])).toEqual([
      ["Revolut", "-3"],
      ["Revolut · Savings", "-10"],
    ]);
    expect(r.warnings.join(" ")).toMatch(/No se importan 1 movimiento en USD/);
  });

  it("cabecera en español y decimales con coma", () => {
    const csv = [
      "Tipo;Producto;Fecha de inicio;Fecha de finalización;Descripción;Importe;Comisión;Divisa;Estado;Saldo",
      "CARD_PAYMENT;Current;2026-11-02 10:00:00;2026-11-02 10:00:01;Café;-3,50;0,00;EUR;COMPLETADO;96,50",
    ].join("\n");
    const t = table(csv);
    expect(revolutPreset.detect(t)).toBeGreaterThan(0.9);
    expect(revolutPreset.parse(t).rows[0]).toMatchObject({ amount: "-3.5", balance: "96.5", date: "2026-11-02" });
  });

  it("reimportar el mismo periodo, o uno que se solapa, no duplica", () => {
    const all = p();
    const d = importParsed(emptyData(), { ...all, rows: all.rows.filter((x) => x.date <= "2026-11-08") }).data;
    expect(importParsed(d, all).inserted).toBe(all.rows.filter((x) => x.date > "2026-11-08").length);
    expect(importParsed(importParsed(d, all).data, all).inserted).toBe(0);
  });
});

describe("N26", () => {
  const p = () => n26Preset.parse(table(text("n26-ejemplo.csv")));

  it("se reconoce solo (formato actual y anterior)", async () => {
    const a = await analyzeFile({ name: "n26.csv", bytes: readFileSync(join(FIX, "n26-ejemplo.csv")) }, []);
    expect(a.kind === "parsed" && a.parse.importer).toBe("n26");
    const old = table(
      [
        '"Date","Payee","Account number","Transaction type","Payment reference","Category","Amount (EUR)","Amount (Foreign Currency)","Type Foreign Currency","Exchange Rate"',
        '"2022-03-01","MERCADONA","","MasterCard Payment","","Supermercado","-20.5","","",""',
        '"2022-03-02","ANA EJEMPLO","ES9100491500051234567892","Income","Cena","Ingresos","15.0","","",""',
      ].join("\n"),
    );
    expect(n26Preset.detect(old)).toBeGreaterThan(0.9);
    expect(n26Preset.parse(old).rows.map((x) => [x.date, x.op, x.amount, x.name])).toEqual([
      ["2022-03-01", "card", "-20.5", "MERCADONA"],
      ["2022-03-02", "transfer_in", "15", "ANA EJEMPLO"],
    ]);
    expect(revolutPreset.detect(old)).toBe(0);
  });

  it("movimientos, tipos y Spaces como cuentas aparte; los pagos en otra divisa, en euros", () => {
    const r = p();
    expect(r.invalidCount).toBe(0);
    expect(r.rows.map((x) => [x.date, x.account, x.op, x.amount])).toEqual([
      ["2026-11-02", "N26", "transfer_in", "1500"],
      ["2026-11-03", "N26", "card", "-23.45"],
      ["2026-11-05", "N26", "direct_debit", "-45.6"],
      ["2026-11-08", "N26", "card", "-11.1"],
      ["2026-11-15", "N26", "cash", "-50"],
      ["2026-11-19", "N26", "transfer_out", "-200"],
      ["2026-11-21", "N26 · Viaje", "transfer_in", "100"],
    ]);
    expect(r.rows[3]).toMatchObject({ name: "Hotel Demo NYC", description: "(-12.00 USD)" });
    expect(r.rows[2]).toMatchObject({ name: "COMPAÑIA DE LUZ DEMO", counterpartyIban: "DE89370400440532013000" });
    // Sin saldo: solo «al día hasta», sin huecos inventados
    const s = accountStatuses(importParsed(emptyData(), r).data.transactions).find((x) => x.account === "N26")!;
    expect(s).toMatchObject({ lastDate: "2026-11-19", withBalance: false, gaps: [] });
  });

  it("el traspaso a tu CaixaBank (por su IBAN) es interno, y su llegada a CaixaBank también", async () => {
    const caixa = await analyzeFile({ name: "c.xls", bytes: readFileSync(join(FIX, "caixabank-ejemplo.xls")) }, []);
    if (caixa.kind !== "parsed") throw new Error("se esperaba CaixaBank");
    const d = importParsed(importParsed(emptyData(), caixa.parse).data, p()).data;
    const toCaixa = d.transactions.find((t) => t.source === "n26" && t.amount === "-200")!;
    const arrival = d.transactions.find((t) => t.source === "caixabank" && t.amount === "200")!;
    expect([toCaixa.kind, arrival.kind]).toEqual(["interno", "interno"]);
  });
});
