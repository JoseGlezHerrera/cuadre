import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { classify } from "../categorize";
import { CsvError, tokenize } from "../import/csv";
import { parseTrCsv } from "../import/tr";
import {
  DataError,
  importRows,
  parseBackup,
  serializeBackup,
  setCategory,
  setOwnAccount,
  setPrice,
  setSellFee,
  transferCounterparties,
} from "../data";
import { Big } from "../money";
import { buildLedger, isLossBlocked, xirr } from "../portfolio";
import { detectSubscriptions, monthSummary, portfolioView, taxReport } from "../reports";
import { emptyData, type AppData, type RawTx } from "../types";
import { emptyMarketSettings } from "../market/types";

const FIXTURE = readFileSync(join(__dirname, "fixtures", "sample.csv"), "utf8");
const HEADER = FIXTURE.split("\n")[0];
const OWN = { ownIbans: ["ES0000000000000000000001"], ownNames: [], reviewedAccounts: true, sellFee: "1", importProfiles: [], accountPrefs: [], market: emptyMarketSettings() };

function loaded(): AppData {
  const { rows } = parseTrCsv(FIXTURE);
  return importRows({ ...emptyData(), settings: OWN }, rows).data;
}
const byId = (d: AppData) => new Map(d.transactions.map((t) => [t.id, t]));

const row = (over: Partial<Record<string, string>>): string => {
  const cols = HEADER.split(",").map((c) => c.replace(/"/g, ""));
  const base: Record<string, string> = {
    datetime: "2026-04-01T10:00:00Z", date: "2026-04-01", account_type: "DEFAULT", category: "CASH",
    type: "CARD_TRANSACTION", amount: "-1", currency: "EUR", transaction_id: "x-1", ...over,
  };
  return cols.map((c) => `"${(base[c] ?? "").replace(/"/g, '""')}"`).join(",");
};
const csv = (...rows: string[]) => [HEADER, ...rows].join("\n");

describe("tokenize (RFC 4180)", () => {
  it("maneja comillas, comillas escapadas, comas y saltos de línea dentro de campos", () => {
    const t = tokenize('a,"b,c","d ""e""","f\ng"\r\n1,2,3,4', ",");
    expect(t).toEqual([["a", "b,c", 'd "e"', "f\ng"], ["1", "2", "3", "4"]]);
  });
  it("rechaza comillas sin cerrar", () => {
    expect(() => tokenize('a,"b', ",")).toThrow(CsvError);
  });
  it("rechaza filas con demasiadas columnas", () => {
    expect(() => tokenize(Array(100).fill("x").join(","), ",")).toThrow(CsvError);
  });
});

describe("parseTrCsv", () => {
  it("lee el fixture y normaliza números", () => {
    const { rows, invalidCount } = parseTrCsv(FIXTURE);
    expect(invalidCount).toBe(0);
    expect(rows).toHaveLength(16);
    const first = rows[0];
    expect(first.amount).toBe("1000");
    expect(rows.find((r) => r.id === "t-014")!.ts).toBe("2026-03-09T11:24:29.819Z");
    expect(rows.find((r) => r.id === "t-015")!.ts).toBe("2026-03-09T11:24:29.938Z");
  });
  it("acepta BOM y separador punto y coma", () => {
    const semi = "﻿" + csv(row({})).replace(/","/g, '";"');
    expect(parseTrCsv(semi).rows).toHaveLength(1);
  });
  it("rechaza un CSV que no es de TR", () => {
    expect(() => parseTrCsv("a,b\n1,2")).toThrow(/Trade Republic/);
    expect(() => parseTrCsv("   ")).toThrow(CsvError);
  });
  it("salta filas inválidas y las informa, sin tumbar la importación", () => {
    const r = parseTrCsv(
      csv(
        row({ transaction_id: "ok-1" }),
        row({ transaction_id: "bad id <script>" }),
        row({ transaction_id: "bad-2", amount: "1e9" }),
        row({ transaction_id: "bad-3", date: "2026-02-30" }),
        row({ transaction_id: "ok-1" }),
      ),
    );
    expect(r.rows.map((x) => x.id)).toEqual(["ok-1"]);
    expect(r.invalidCount).toBe(3);
    expect(r.duplicatesInFile).toBe(1);
  });
  it("limpia caracteres de control y bidi en textos", () => {
    const r = parseTrCsv(csv(row({ name: "EVIL‮TXT\u0007" })));
    expect(r.rows[0].name).toBe("EVIL TXT");
  });
});

describe("clasificación", () => {
  const d = loaded();
  const tx = byId(d);
  it("clasifica tipos y categorías", () => {
    expect(tx.get("t-001")!.kind).toBe("interno");
    expect(tx.get("t-010")!.kind).toBe("interno");
    expect(tx.get("t-005")!.category).toBe("Supermercado");
    expect(tx.get("t-006")!.category).toBe("Suscripciones y digital");
    expect(tx.get("t-008")!.category).toBe("Compras");
    expect(tx.get("t-011")!.category).toBe("Intereses");
    expect(tx.get("t-012")!.category).toBe("Nómina e ingresos");
    expect(tx.get("t-013")!.kind).toBe("inversion");
    expect(tx.get("t-016")!.category).toBe("Comisiones");
  });
  it("las palabras clave van por palabra completa", () => {
    const [r] = parseTrCsv(csv(row({ name: "SPARKLE BAR", mcc_code: "5813" }))).rows;
    expect(classify(r, OWN, []).category).toBe("Restauración"); // no "Supermercado" por SPAR
  });
  it("una regla de gasto no se aplica a un ingreso", () => {
    const [r] = parseTrCsv(csv(row({ type: "TRANSFER_INBOUND", amount: "50", counterparty_name: "PEPE", name: "PEPE" }))).rows;
    expect(classify(r, OWN, [{ pattern: "PEPE", category: "Ocio" }]).category).toBe("Nómina e ingresos");
  });
});

describe("importación", () => {
  it("es idempotente", () => {
    const d = loaded();
    const again = importRows(d, parseTrCsv(FIXTURE).rows);
    expect(again.inserted).toBe(0);
    expect(again.skipped).toBe(16);
  });
  it("avisa de tipos desconocidos", () => {
    expect(parseTrCsv(csv(row({ type: "SOMETHING_NEW", amount: "3" }))).unknownTypes).toEqual(["SOMETHING_NEW"]);
  });
});

describe("resumen mensual", () => {
  it("cuadra enero", () => {
    const s = monthSummary(loaded().transactions, "2026-01");
    expect(s.spend).toBeCloseTo(98.49); // 45.50 + 12.99 + 60 - 20 de devolución
    expect(s.income).toBeCloseTo(4.05); // interés neto de retención
    expect(s.invested).toBeCloseTo(101);
    expect(s.byCategory.find((c) => c.category === "Compras")!.amount).toBeCloseTo(40);
  });
  it("el saldo acumulado usa importes exactos", () => {
    const d = loaded();
    const total = d.transactions.reduce((a, t) => a.plus(t.amount ?? 0).plus(t.fee ?? 0).plus(t.tax ?? 0), new Big(0));
    expect(monthSummary(d.transactions, "2026-12").balanceEnd).toBe(Number(total.round(2).toString()));
  });
});

describe("suscripciones", () => {
  it("detecta Netflix y no un bar diario", () => {
    const coffees = Array.from({ length: 40 }, (_, i) => {
      const day = new Date(Date.UTC(2026, 1, 1 + i)).toISOString().slice(0, 10);
      return row({ transaction_id: `c-${i}`, date: day, datetime: `${day}T08:00:00Z`, name: "BAR PEPE", amount: "-1.20", mcc_code: "5814" });
    });
    const netflix = ["03", "04"].map((m) =>
      row({ transaction_id: `nf-${m}`, date: `2026-${m}-20`, datetime: `2026-${m}-20T08:00:00Z`, name: "NETFLIX.COM", amount: "-12.99" }),
    );
    const d = importRows(loaded(), parseTrCsv(csv(...coffees, ...netflix)).rows).data;
    expect(detectSubscriptions(d.transactions).map((s) => s.merchant)).toEqual(["NETFLIX.COM"]);
  });
  it("no muestra suscripciones canceladas (sin cargos en 45 días)", () => {
    // En el fixture Netflix se cobra en enero y febrero, pero los datos llegan hasta mayo
    expect(detectSubscriptions(loaded().transactions)).toEqual([]);
  });
});

describe("cartera y FIFO", () => {
  it("calcula lotes, coste de IPO y ganancias", () => {
    const d = loaded();
    const l = buildLedger(d.transactions);
    const acme = l.positions.find((p) => p.symbol === "US0000000001")!;
    expect(acme.shares.toString()).toBe("5");
    expect(acme.cost.toString()).toBe("100.5"); // mitad del 2º lote (200 + 1)
    const ipo = l.positions.find((p) => p.symbol === "US0000000002")!;
    expect(ipo.cost.toString()).toBe("152.32"); // 2 × 75,659514 = 151,32 + 1 € de acceso
    expect(l.sales[0].gain.toString()).toBe("247.5"); // 449 - (101 + 100.5)
  });
  it("valor, P/L y XIRR con precios", () => {
    let d = loaded();
    d = setPrice(d, "US0000000001", "40");
    d = setPrice(d, "US0000000002", "80,5");
    const v = portfolioView(d.transactions, d.prices, new Date("2026-12-31T00:00:00Z"));
    expect(v.totalValue).toBeCloseTo(5 * 40 + 2 * 80.5);
    expect(v.pnl).toBeCloseTo(361 - 252.82);
    expect(v.realized).toBeCloseTo(247.5);
    // Menos de un año de historial: no se anualiza (daría cifras engañosas)
    expect(v.xirr).toBeNull();
    const later = portfolioView(d.transactions, d.prices, new Date("2027-01-10T00:00:00Z"));
    expect(later.xirr).not.toBeNull();
  });
  it("venta sin compras suficientes avisa", () => {
    const r = parseTrCsv(csv(row({ category: "TRADING", type: "SELL", symbol: "US9", shares: "3", price: "10", amount: "30" }))).rows;
    expect(buildLedger(importRows(emptyData(), r).data.transactions).warnings).toHaveLength(1);
  });
  it("regla de los 2 meses: recompra posterior bloquea la pérdida", () => {
    const r = parseTrCsv(
      csv(
        row({ transaction_id: "b1", date: "2026-01-10", datetime: "2026-01-10T10:00:00Z", category: "TRADING", type: "BUY", symbol: "US9", shares: "1", price: "100", amount: "-100" }),
        row({ transaction_id: "s1", date: "2026-03-01", datetime: "2026-03-01T10:00:00Z", category: "TRADING", type: "SELL", symbol: "US9", shares: "1", price: "80", amount: "80" }),
        row({ transaction_id: "b2", date: "2026-04-15", datetime: "2026-04-15T10:00:00Z", category: "TRADING", type: "BUY", symbol: "US9", shares: "1", price: "70", amount: "-70" }),
      ),
    ).rows;
    const txs = importRows(emptyData(), r).data.transactions;
    const l = buildLedger(txs);
    expect(isLossBlocked(l.sales[0], l.buys)).toBe(true);
    // Sin la recompra, la pérdida sí computa (el lote vendido no cuenta)
    const l2 = buildLedger(txs.filter((t) => t.id !== "b2"));
    expect(isLossBlocked(l2.sales[0], l2.buys)).toBe(false);
    const tax = taxReport(txs, 2026);
    expect(tax.blockedLosses).toBe(20);
    expect(tax.losses).toBe(0);
  });
  it("xirr: 100 → 110 en un año = 10 %", () => {
    const r = xirr([{ date: "2025-01-01", amount: new Big(-100) }, { date: "2026-01-01", amount: new Big(110) }]);
    expect(r).toBeCloseTo(0.1, 4);
  });
  it("xirr devuelve null con flujos sin sentido", () => {
    expect(xirr([{ date: "2025-01-01", amount: new Big(-100) }])).toBeNull();
    expect(xirr([{ date: "2025-01-01", amount: new Big(-100) }, { date: "2025-01-05", amount: new Big(100) }])).toBeNull();
  });
});

describe("Renta", () => {
  it("intereses por tipo de movimiento aunque se cambie la categoría", () => {
    const d = setCategory(loaded(), "t-011", "Otros ingresos", false).data;
    const t = taxReport(d.transactions, 2026);
    expect(t.interest).toBe(5);
    expect(t.interestWithholding).toBe(0.95);
    expect(t.gains).toBe(247.5);
    expect(t.sales).toHaveLength(1);
  });
});

describe("edición", () => {
  it("aplicar categoría a todo el comercio crea regla y afecta a futuros imports", () => {
    const { data, updated } = setCategory(loaded(), "t-006", "Ocio", true);
    expect(updated).toBe(2);
    const more = parseTrCsv(csv(row({ transaction_id: "n-3", name: "NETFLIX.COM", amount: "-12.99", mcc_code: "4899" }))).rows;
    const after = importRows(data, more).data;
    expect(byId(after).get("n-3")!.category).toBe("Ocio");
  });
  it("rechaza categorías que no encajan", () => {
    expect(() => setCategory(loaded(), "t-006", "Nómina e ingresos", false)).toThrow(DataError);
    expect(() => setCategory(loaded(), "t-002", "Ocio", false)).toThrow(DataError);
  });
  it("marcar cuenta propia reclasifica", () => {
    let d = loaded();
    expect(byId(d).get("t-012")!.kind).toBe("ingreso");
    d = setOwnAccount(d, { name: "EMPRESA SL", iban: "ES0000000000000000000099" }, true);
    expect(byId(d).get("t-012")!.kind).toBe("interno");
    expect(transferCounterparties(d).filter((c) => c.own)).toHaveLength(2);
    d = setOwnAccount(d, { name: "EMPRESA SL", iban: "ES0000000000000000000099" }, false);
    expect(byId(d).get("t-012")!.kind).toBe("ingreso");
  });
  it("precios diminutos se guardan sin notación exponencial y sobreviven a la recarga", () => {
    const d = setPrice(loaded(), "US0000000001", "0,00000001");
    expect(d.prices[0].price).toBe("0.00000001");
    expect(parseBackup(serializeBackup(d)).prices).toHaveLength(1);
  });
  it("valida precios", () => {
    expect(() => setPrice(loaded(), "US0000000001", "-3")).toThrow(DataError);
    expect(() => setPrice(loaded(), "US0000000001", "abc")).toThrow(DataError);
    expect(() => setPrice(loaded(), "XX", "3")).toThrow(DataError);
  });
});

describe("copia de seguridad", () => {
  it("ida y vuelta sin pérdidas", () => {
    const d = setPrice(setCategory(loaded(), "t-006", "Ocio", true).data, "US0000000001", "40");
    const back = parseBackup(serializeBackup(d));
    expect(back).toEqual(d);
  });
  it("rechaza basura y no contamina prototipos", () => {
    expect(() => parseBackup("no json")).toThrow(DataError);
    expect(() => parseBackup('{"version":2}')).toThrow(DataError);
    const evil = JSON.parse(serializeBackup(loaded()));
    evil.transactions[0].amount = "1e400";
    expect(() => parseBackup(JSON.stringify(evil))).toThrow(DataError);
    const proto = '{"version":1,"transactions":[],"rules":[{"pattern":"__proto__","category":"Ocio"}],"prices":[],"settings":{"ownIbans":[],"ownNames":[],"reviewedAccounts":false},"__proto__":{"polluted":true}}';
    const d = parseBackup(proto);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(d.rules).toEqual([{ pattern: "__proto__", category: "Ocio" }]);
  });
  it("copias antiguas sin comisión usan 1 € y una comisión manipulada se ignora", () => {
    const old = JSON.parse(serializeBackup(loaded()));
    delete old.settings.sellFee;
    expect(parseBackup(JSON.stringify(old)).settings.sellFee).toBe("1");
    old.settings.sellFee = "999999";
    expect(parseBackup(JSON.stringify(old)).settings.sellFee).toBe("1");
    old.settings.sellFee = "2";
    expect(parseBackup(JSON.stringify(old)).settings.sellFee).toBe("2");
  });
  it("comisión de venta configurable y validada", () => {
    expect(setSellFee(loaded(), "2,5").settings.sellFee).toBe("2.5");
    expect(() => setSellFee(loaded(), "-1")).toThrow(DataError);
    expect(() => setSellFee(loaded(), "1e3")).toThrow(DataError);
  });
  it("descarta categorías desconocidas y precios de activos inexistentes", () => {
    const evil = JSON.parse(serializeBackup(loaded()));
    evil.transactions[0].category = "<img src=x>";
    evil.prices = [{ symbol: "ZZZ", price: "1", updatedAt: new Date().toISOString() }];
    const d = parseBackup(JSON.stringify(evil));
    expect(d.prices).toEqual([]);
    expect(d.transactions.every((t) => t.category !== "<img src=x>")).toBe(true);
  });
});

// Fuzz básico: el parser nunca debe lanzar algo que no sea CsvError ni colgarse
describe("fuzz del parser", () => {
  it("entradas aleatorias", () => {
    const alphabet = ['"', ",", ";", "\n", "\r", "a", "1", ".", "-", " ", "﻿"];
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let i = 0; i < 2000; i++) {
      const len = Math.floor(rnd() * 200);
      let s = rnd() < 0.5 ? HEADER + "\n" : "";
      for (let j = 0; j < len; j++) s += alphabet[Math.floor(rnd() * alphabet.length)];
      try {
        const r = parseTrCsv(s);
        r.rows.forEach((x: RawTx) => expect(x.id).toMatch(/^[A-Za-z0-9._:-]+$/));
      } catch (e) {
        expect(e).toBeInstanceOf(CsvError);
      }
    }
  });
});
