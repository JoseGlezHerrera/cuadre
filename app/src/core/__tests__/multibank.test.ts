import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importParsed, importRows, parseBackup, reclassifyAll, saveProfile, serializeBackup, setOwnAccount } from "../data";
import { analyzeFile } from "../import/index";
import { parseTrCsv } from "../import/tr";
import { balanceAt, taxReport } from "../reports";
import { emptyData, type AppData, type ImportProfile, type RawTx, type Tx } from "../types";

const TR_CSV = readFileSync(join(__dirname, "fixtures", "sample.csv"), "utf8");
const CAIXA = new Uint8Array(readFileSync(join(__dirname, "..", "import", "__tests__", "fixtures", "caixabank-ejemplo.xls")));
const CAIXA_IBAN = "ES1921009999110000123456";

const caixa = async () => {
  const a = await analyzeFile({ name: "c.xls", bytes: CAIXA }, []);
  if (a.kind !== "parsed") throw new Error("se esperaba CaixaBank");
  return a.parse;
};

let n = 0;
const tx = (over: Partial<RawTx>): RawTx => ({
  id: `x-${++n}`,
  source: "test",
  account: "Banco A",
  ts: `${over.date ?? "2026-11-10"}T12:00:00.000Z`,
  date: "2026-11-10",
  op: "transfer_out",
  recurring: false,
  sourceType: "",
  name: "",
  description: "",
  amount: "-100",
  fee: null,
  tax: null,
  currency: "EUR",
  balance: null,
  symbol: "",
  shares: null,
  price: null,
  assetClass: "",
  counterpartyName: "",
  counterpartyIban: "",
  mccCode: "",
  ...over,
});
const OWN = "ES7600000000000000000002";
const withOwn = (): AppData => ({ ...emptyData(), settings: { ...emptyData().settings, ownIbans: [OWN] } });
const kinds = (d: AppData) => Object.fromEntries(d.transactions.map((t) => [t.id, t.kind]));

describe("traspasos entre tus cuentas (varios bancos)", () => {
  const out = tx({ id: "out", counterpartyIban: OWN, amount: "-100" }); // ya es interno: va a una cuenta tuya
  const inB = tx({ id: "in", account: "Banco B", op: "transfer_in", amount: "100", date: "2026-11-11", counterpartyName: "YO MISMO" });

  it("el otro lado de un traspaso a una cuenta tuya también es interno", () => {
    const d = importRows(withOwn(), [out, inB]).data;
    expect(kinds(d)).toEqual({ out: "interno", in: "interno" });
  });

  it("da igual el orden de importación", () => {
    const first = importRows(withOwn(), [inB]).data;
    expect(kinds(first).in).toBe("ingreso");
    expect(kinds(importRows(first, [out]).data)).toEqual({ out: "interno", in: "interno" });
  });

  it("no empareja: misma cuenta, más de 4 días, otro importe, pagos con tarjeta ni lo categorizado a mano", () => {
    const cases: RawTx[] = [
      tx({ id: "same", account: "Banco A", op: "transfer_in", amount: "100" }),
      tx({ id: "far", account: "Banco B", op: "transfer_in", amount: "100", date: "2026-11-15" }),
      tx({ id: "diff", account: "Banco B", op: "transfer_in", amount: "99.99" }),
      tx({ id: "card", account: "Banco B", op: "card", amount: "100" }),
    ];
    for (const c of cases) expect(kinds(importRows(withOwn(), [out, c]).data)[c.id], c.id).not.toBe("interno");
    const locked = importRows(withOwn(), [inB]).data;
    const lockedData: AppData = {
      ...locked,
      transactions: locked.transactions.map((t): Tx => ({ ...t, category: "Otros ingresos", categoryLocked: true })),
    };
    expect(kinds(importRows(lockedData, [out]).data).in).toBe("ingreso");
  });

  it("uno con uno: con dos candidatos iguales, solo el más cercano", () => {
    const near = tx({ id: "near", account: "Banco B", op: "transfer_in", amount: "100", date: "2026-11-10" });
    const later = tx({ id: "later", account: "Banco C", op: "transfer_in", amount: "100", date: "2026-11-12" });
    expect(kinds(importRows(withOwn(), [out, near, later]).data)).toMatchObject({ near: "interno", later: "ingreso" });
  });

  it("si desmarcas la cuenta propia, los dos lados vuelven a contar", () => {
    const d = importRows(withOwn(), [out, inB]).data;
    const undone = setOwnAccount(d, { name: "", iban: OWN }, false);
    expect(kinds(undone)).toEqual({ out: "gasto", in: "ingreso" });
    expect(kinds(reclassifyAll(undone))).toEqual({ out: "gasto", in: "ingreso" });
  });
});

describe("importar un banco nuevo junto a Trade Republic", () => {
  it("el IBAN del extracto queda como cuenta tuya y se reclasifica lo que ya había", async () => {
    const tr = importRows(emptyData(), [
      tx({ id: "tr-out", source: "tr", account: "Trade Republic", counterpartyIban: CAIXA_IBAN, amount: "-200", date: "2026-11-20" }),
      tx({ id: "tr-in", source: "tr", account: "Trade Republic", op: "transfer_in", counterpartyIban: CAIXA_IBAN, amount: "50", date: "2026-11-12" }),
    ]).data;
    expect(kinds(tr)).toEqual({ "tr-out": "gasto", "tr-in": "ingreso" });
    const r = importParsed(tr, await caixa());
    expect(r.ownIbansAdded).toEqual([CAIXA_IBAN]);
    expect(r.newAccount).toBe(true);
    expect(r.data.settings.reviewedAccounts).toBe(false);
    const k = kinds(r.data);
    expect(k["tr-out"]).toBe("interno");
    expect(k["tr-in"]).toBe("interno");
    // Y sus contrapartidas en CaixaBank: la transferencia recibida y la «Tarjeta» de 50 € (recarga a TR)
    const caixaSide = r.data.transactions.filter((t) => t.source === "caixabank" && t.kind === "interno");
    expect(caixaSide.map((t) => [t.date, t.amount]).sort()).toEqual([
      ["2026-11-12", "-50"],
      ["2026-11-20", "200"],
    ]);
    // Reimportar el mismo archivo no cambia nada
    const again = importParsed(r.data, await caixa());
    expect(again.inserted).toBe(0);
    expect(again.newAccount).toBe(false);
    expect(again.ownIbansAdded).toEqual([]);
  });

  it("Resumen y Renta suman todos los bancos: saldo cuenta a cuenta e intereses de cualquiera", async () => {
    const trOnly = importRows(emptyData(), parseTrCsv(TR_CSV).rows).data;
    const both = importParsed(trOnly, await caixa()).data;
    // CaixaBank aporta su último saldo (no la suma de sus movimientos); TR, su histórico completo
    expect(balanceAt(both.transactions, "2026-11").minus(balanceAt(trOnly.transactions, "2026-11")).toFixed(2)).toBe("2673.39");
    const a = taxReport(trOnly.transactions, 2026);
    const b = taxReport(both.transactions, 2026);
    expect(b.interest - a.interest).toBeCloseTo(0.37, 2);
    expect(b.interestWithholding - a.interestWithholding).toBeCloseTo(0.07, 2);
  });
});

describe("copias de seguridad y datos guardados", () => {
  const PROFILE: ImportProfile = {
    id: "fmt-abc123",
    name: "Banco X",
    headerRow: 0,
    columns: { date: 0, description: 1, amount: 2, debit: null, credit: null, balance: null, currency: null },
    dateOrder: "dmy",
    decimal: ",",
    createdAt: "2026-12-01T10:00:00.000Z",
  };

  it("la versión anterior (solo Trade Republic) se migra al modelo nuevo", () => {
    const v1 = {
      version: 1,
      transactions: [
        {
          id: "t-1", ts: "2026-11-01T10:00:00.000Z", date: "2026-11-01", accountType: "DEFAULT", trCategory: "CASH",
          type: "CARD_TRANSACTION", assetClass: "", name: "MERCADONA", symbol: "", shares: null, price: null, amount: "-10",
          fee: null, tax: null, currency: "EUR", description: "", counterpartyName: "", counterpartyIban: "", mccCode: "5411",
          kind: "gasto", category: "Supermercado", categoryLocked: false,
        },
        {
          id: "t-2", ts: "2026-11-02T10:00:00.000Z", date: "2026-11-02", accountType: "DEFAULT", trCategory: "TRADING",
          type: "SAVINGS_PLAN_EXECUTED", assetClass: "FUND", name: "ETF DEMO", symbol: "IE0000000001", shares: "1", price: "100",
          amount: "-100", fee: null, tax: null, currency: "EUR", description: "Savings plan", counterpartyName: "",
          counterpartyIban: "", mccCode: "", kind: "inversion", category: "Inversión", categoryLocked: false,
        },
        {
          id: "demo-1", ts: "2026-11-03T10:00:00.000Z", date: "2026-11-03", accountType: "DEFAULT", trCategory: "CASH",
          type: "INTEREST_PAYMENT", assetClass: "", name: "", symbol: "", shares: null, price: null, amount: "1.5", fee: null,
          tax: "-0.29", currency: "EUR", description: "", counterpartyName: "", counterpartyIban: "", mccCode: "",
          kind: "ingreso", category: "Intereses", categoryLocked: false,
        },
      ],
      rules: [{ pattern: "MERCADONA", category: "Supermercado" }],
      prices: [],
      settings: { ownIbans: [], ownNames: [], reviewedAccounts: true, sellFee: "1" },
    };
    const d = parseBackup(JSON.stringify(v1));
    expect(d.version).toBe(2);
    expect(d.settings.importProfiles).toEqual([]);
    const byId = Object.fromEntries(d.transactions.map((t) => [t.id, t]));
    expect(byId["t-1"]).toMatchObject({ source: "tr", account: "Trade Republic", op: "card", sourceType: "CARD_TRANSACTION", balance: null });
    expect(byId["t-2"]).toMatchObject({ op: "buy", recurring: true, kind: "inversion" });
    expect(byId["demo-1"]).toMatchObject({ source: "demo", account: "Cuenta de ejemplo", op: "interest" });
    expect(d.rules).toEqual(v1.rules);
  });

  it("ida y vuelta con formatos guardados y saldos", async () => {
    let d = importParsed(emptyData(), await caixa()).data;
    d = saveProfile(d, PROFILE);
    expect(parseBackup(serializeBackup(d))).toEqual(d);
  });

  it("un formato dañado se descarta sin invalidar la copia; un movimiento dañado, sí la invalida", async () => {
    const d = saveProfile(importParsed(emptyData(), await caixa()).data, PROFILE);
    const raw = JSON.parse(serializeBackup(d));
    raw.settings.importProfiles.push({ ...PROFILE, id: "fmt-x", columns: { ...PROFILE.columns, amount: null } });
    raw.settings.importProfiles.push({ ...PROFILE, id: "../../etc" });
    expect(parseBackup(JSON.stringify(raw)).settings.importProfiles).toEqual([PROFILE]);
    raw.transactions[0].op = "steal";
    expect(() => parseBackup(JSON.stringify(raw))).toThrow(/dañada/);
  });
});
