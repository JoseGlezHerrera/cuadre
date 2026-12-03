import { describe, expect, it } from "vitest";
import { MAX_FILE_BYTES, checkSize, cleanText, decodeText, normKey, sniffContainer } from "../bytes";
import { sniffDelimiter, tokenize } from "../csv";
import { idFactory, stableHash } from "../hash";
import { cleanMerchant, ibanFromCcc, inferOp, validIban } from "../infer";
import { balanceGaps, chronological, noonTimestamps } from "../statement";
import {
  excelSerialToIso,
  guessDateOrder,
  guessDecimal,
  looksLikeAmount,
  looksLikeDate,
  numberToDecimal,
  parseAmount,
  parseDate,
} from "../values";

const enc = (s: string) => new TextEncoder().encode(s);

describe("importes", () => {
  it.each([
    ["1.234,56", ",", "1234.56"],
    ["-1.234,56", ",", "-1234.56"],
    ["1,234.56", ".", "1234.56"],
    ["1 234,56", ",", "1234.56"], // espacio fino
    ["1 234,56", ",", "1234.56"], // espacio duro
    ["1'234.56", ".", "1234.56"],
    ["12,34-", ",", "-12.34"], // signo al final (algunos bancos)
    ["(12,34)", ",", "-12.34"], // contabilidad
    ["−12,34", ",", "-12.34"], // signo menos tipográfico
    ["+12,30", ",", "12.3"],
    ["12,34 €", ",", "12.34"],
    ["EUR -5", ",", "-5"],
    ["$1,000.00", ".", "1000"],
    [",5", ",", "0.5"],
    ["0,00", ",", "0"],
    ["-0,00", ",", "0"],
    ["007", ",", "7"],
    ["1.234.567,891", ",", "1234567.891"],
  ])("%s (decimales con «%s») → %s", (raw, dec, out) => {
    expect(parseAmount(raw, dec as "," | ".")).toBe(out);
  });

  it("celdas numéricas de Excel: sin ruido de coma flotante", () => {
    expect(parseAmount(-0.07, ",")).toBe("-0.07");
    expect(parseAmount(2673.39, ",")).toBe("2673.39");
    expect(parseAmount(0.1 + 0.2, ",")).toBe("0.3");
    expect(numberToDecimal(-0)).toBe("0");
    expect(() => numberToDecimal(Infinity)).toThrow();
    expect(() => numberToDecimal(1e16)).toThrow();
  });

  it.each(["", "  ", "abc", "1,2,3,4-5", "12..3", "--5", "1e5", "0x10", "12,", "1.23,4", "1,234.56", "12.5"])(
    "rechaza «%s» con decimales con coma (nunca un número mal leído en silencio)",
    (raw) => {
      expect(() => parseAmount(raw, ",")).toThrow(/importe/);
    },
  );
  it.each(["1.234,56", "1,5", "12,34.5"])("rechaza «%s» con decimales con punto", (raw) => {
    expect(() => parseAmount(raw, ".")).toThrow(/importe/);
  });

  it("adivina el separador decimal por votación (sin pistas: coma)", () => {
    expect(guessDecimal(["1.234,56", "-12,5", "3"])).toBe(",");
    expect(guessDecimal(["1,234.56", "-12.5", "3"])).toBe(".");
    expect(guessDecimal(["1.234", "2.000"])).toBe(","); // ambiguo: no vota
    expect(guessDecimal(["1,234,567", "12"])).toBe("."); // varias comas = miles
    expect(guessDecimal([])).toBe(",");
    expect(guessDecimal([12.5, null, true])).toBe(",");
  });
});

describe("fechas", () => {
  it.each([
    ["31/12/2026", "dmy", "2026-12-31"],
    ["1/2/26", "dmy", "2026-02-01"],
    ["01-02-2026", "dmy", "2026-02-01"],
    ["01.02.2026", "dmy", "2026-02-01"],
    ["02/01/2026", "mdy", "2026-02-01"],
    ["2026-12-31", "dmy", "2026-12-31"],
    ["2026/1/5", "mdy", "2026-01-05"],
    ["2026-12-31T23:59:59Z", "dmy", "2026-12-31"],
    ["31/12/2026 10:15", "dmy", "2026-12-31"],
    ["20261231", "dmy", "2026-12-31"],
  ])("%s (%s) → %s", (raw, order, out) => {
    expect(parseDate(raw, order as "dmy" | "mdy" | "ymd")).toBe(out);
  });

  it("fechas serie de Excel (1900 y 1904)", () => {
    expect(excelSerialToIso(46356)).toBe("2026-11-30");
    expect(parseDate(46356.75, "dmy")).toBe("2026-11-30"); // con hora
    expect(excelSerialToIso(46356 - 1462, true)).toBe("2026-11-30");
    expect(excelSerialToIso(0)).toBeNull();
    expect(excelSerialToIso(NaN)).toBeNull();
  });

  it.each(["31/02/2026", "29/02/2025", "2026-13-01", "00/01/2026", "1/1/1999", "hoy", "", "12/2026"])("rechaza «%s»", (raw) => {
    expect(() => parseDate(raw, "dmy")).toThrow(/fecha/);
  });

  it("si las fechas van con el año delante, una fecha día/mes/año no se adivina: se rechaza", () => {
    expect(() => parseDate("01/11/2026", "ymd")).toThrow(/fecha no válida/);
    expect(parseDate("2026-11-01", "ymd")).toBe("2026-11-01");
  });

  it("acepta el 29 de febrero de un año bisiesto", () => {
    expect(parseDate("29/02/2028", "dmy")).toBe("2028-02-29");
  });

  it("adivina el orden día/mes", () => {
    expect(guessDateOrder(["01/02/2026", "13/02/2026"])).toBe("dmy");
    expect(guessDateOrder(["02/13/2026", "02/01/2026"])).toBe("mdy");
    expect(guessDateOrder(["2026-02-13"])).toBe("ymd");
    expect(guessDateOrder(["01/02/2026"])).toBe("dmy"); // sin pistas: formato español
  });

  it("reconoce celdas con pinta de fecha o de importe (para proponer columnas)", () => {
    expect(looksLikeDate("31/12/2026")).toBe(true);
    expect(looksLikeDate(46356)).toBe(true);
    expect(looksLikeDate("-12,34")).toBe(false);
    expect(looksLikeDate("1.234,56")).toBe(false);
    expect(looksLikeAmount("-12,34")).toBe(true);
    expect(looksLikeAmount("31/12/2026")).toBe(false);
    expect(looksLikeAmount("MERCADONA")).toBe(false);
  });
});

describe("texto y codificaciones", () => {
  const latin1 = Uint8Array.from([0x4d, 0xe1, 0x73, 0x20, 0x80, 0x31]); // «Más €1» en Windows-1252

  it("UTF-8 (con y sin BOM), UTF-16 con BOM y Windows-1252/ISO-8859-1", () => {
    expect(decodeText(enc("Más € ñ"))).toEqual({ text: "Más € ñ", encoding: "utf-8" });
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, ...enc("Más")]))).toEqual({ text: "Más", encoding: "utf-8" });
    expect(decodeText(latin1)).toEqual({ text: "Más €1", encoding: "windows-1252" });
    const le = Uint8Array.from([0xff, 0xfe, 0x4d, 0, 0xe1, 0, 0x73, 0]);
    expect(decodeText(le)).toEqual({ text: "Más", encoding: "utf-16le" });
    const be = Uint8Array.from([0xfe, 0xff, 0, 0x4d, 0, 0xe1, 0, 0x73]);
    expect(decodeText(be)).toEqual({ text: "Más", encoding: "utf-16be" });
  });

  it("qué es el archivo por su contenido, no por la extensión", () => {
    expect(sniffContainer(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe("cfb");
    expect(sniffContainer(enc("PK\u0003\u0004..."))).toBe("zip");
    expect(sniffContainer(enc("%PDF-1.7"))).toBe("pdf");
    expect(sniffContainer(Uint8Array.from([0xff, 0xfe, 0x41, 0]))).toBe("text");
    expect(sniffContainer(enc("Fecha;Importe\r\n"))).toBe("text");
    expect(sniffContainer(latin1)).toBe("text");
    expect(sniffContainer(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 1, 2, 3]))).toBe("binary");
  });

  it("tamaño: vacío o más de 10 MB", () => {
    expect(() => checkSize(new Uint8Array(0))).toThrow(/vacío/);
    expect(() => checkSize(new Uint8Array(MAX_FILE_BYTES + 1))).toThrow(/10 MB/);
    expect(() => checkSize(new Uint8Array(MAX_FILE_BYTES))).not.toThrow();
  });

  it("limpia caracteres de control y de dirección (bidi), y normaliza cabeceras", () => {
    expect(cleanText("a\u0000b‮c⁦d﻿  e")).toBe("a b c d e");
    expect(cleanText("x".repeat(500)).length).toBe(300);
    expect(normKey("  Más datos ")).toBe("mas datos");
    expect(normKey("Importe (€)")).toBe("importe");
    expect(normKey("F. Operación")).toBe("f operacion");
  });
});

describe("CSV: separador y comillas", () => {
  it.each([
    ["Fecha;Concepto;Importe\n01/01/2026;Café, con leche;-1,20", ";"],
    ["Date,Description,Amount\n2026-01-01,\"Coffee; large\",-1.20", ","],
    ["Fecha\tConcepto\tImporte\n01/01/2026\tCafé\t-1,20", "\t"],
    ["Fecha|Concepto|Importe\n01/01/2026|Café|-1,20", "|"],
  ])("detecta el separador", (text, sep) => {
    expect(sniffDelimiter(text)).toBe(sep);
  });

  it("con títulos de una sola celda encima de la tabla", () => {
    const text = "Movimientos de la cuenta\nDel 1 al 30 de noviembre\nFecha;Concepto;Importe\n01/11/2026;A;-1\n02/11/2026;B;-2";
    expect(sniffDelimiter(text)).toBe(";");
  });

  it("comillas, separadores y saltos de línea dentro de un campo, CRLF y filas vacías", () => {
    const rows = tokenize('a;"b;c";"d ""e"""\r\n\r\n"multi\nlínea";2;3\r\n', ";");
    expect(rows.filter((r) => r.some((c) => c !== ""))).toEqual([
      ["a", "b;c", 'd "e"'],
      ["multi\nlínea", "2", "3"],
    ]);
  });

  it("comillas sin cerrar: error claro", () => {
    expect(() => tokenize('a;"b\n1;2', ";")).toThrow(/Comillas sin cerrar/);
  });
});

describe("identificadores estables", () => {
  it("mismo contenido → mismo id; filas idénticas no se funden", () => {
    const a = idFactory("x");
    const b = idFactory("x");
    const row = ["2026-11-03", "CAFE", "-1.2"];
    expect(a(row)).toBe(b(row));
    const second = a(row);
    expect(second).toMatch(/\.2$/);
    expect(new Set([a(["1"]), a(["2"])]).size).toBe(2);
    expect(stableHash(["a", "b"])).not.toBe(stableHash(["ab"]));
    expect(stableHash(["a", null])).toBe(stableHash(["a", ""]));
  });
});

describe("operación deducida del concepto", () => {
  it.each([
    ["TRANSFER INMEDIATA", 200, true, "transfer_in"],
    ["TRANSFERENCIA A FAVOR DE ...", -50, true, "transfer_out"],
    ["TRANSF. NOMINA", 1500, false, "transfer_in"],
    ["Bizum enviado", -15, true, "transfer_out"],
    ["NÓMINA EMPRESA", 1500, false, "transfer_in"],
    ["RECIBO LUZ", -61.2, true, "direct_debit"],
    ["ADEUDO SEPA GIMNASIO", -30, false, "direct_debit"],
    ["REINTEGRO CAJERO", -40, false, "cash"],
    ["RETENCIÓN IRPF", -0.07, false, "withholding"],
    ["ABONO INTERESES", 0.37, false, "interest"],
    ["INTERESES DEUDORES", -3, false, "fee"],
    ["COMISIÓN MANTENIMIENTO", -6, false, "fee"],
    ["COMPRA TARJ. 5402XXXXXXXX1234 MERCADONA", -20, false, "card"],
    ["COMPRA EN PANADERIA DEMO, MADRID, TARJETA 1234XXXXXXXX5678 , COMISION 0,00", -2.5, false, "card"],
    ["PAGO MOVIL EN BAR DEMO, TEULADA, TARJ. :*123456", -3, false, "card"],
    ["COMISION DE MANTENIMIENTO", -6, false, "fee"],
    ["RETIRADA DE EFECTIVO EN CAJERO AUTOMATICO", -40, false, "cash"],
    ["DEVOLUCION WWW.AMAZON", 35.5, false, "card"],
    ["CRV*FARMACIA CENTRAL", -12.45, false, "card"],
    ["TRANSFORMACIONES DEMO SL", -100, false, "card"], // no es una transferencia
    ["PENSION COMPLETA HOTEL", -300, false, "card"], // cargo: no es una pensión cobrada
  ])("%s (%d) → %s", (concept, amount, withParty, op) => {
    expect(inferOp(concept, amount, withParty).op).toBe(op);
  });

  it("lo que no se reconoce no se inventa", () => {
    expect(inferOp("Proceso de cambio", -1404.9, true)).toEqual({ op: "other", known: false });
    expect(inferOp("ABONO VARIOS", 10, false)).toEqual({ op: "other", known: false });
  });

  it("nombre del comercio sin prefijos del TPV ni números de tarjeta", () => {
    expect(cleanMerchant("CRV*SUPERMERCADO EL PINO")).toBe("SUPERMERCADO EL PINO");
    expect(cleanMerchant("PAYPAL *NETFLIX")).toBe("NETFLIX");
    expect(cleanMerchant("COMPRA TARJ. 5402XXXXXXXX1234 MERCADONA")).toBe("MERCADONA");
    expect(cleanMerchant("ANTHROPIC* CLAUDE")).toBe("ANTHROPIC* CLAUDE");
    expect(cleanMerchant("COMPRA EN PANADERIA DEMO, MADRID, TARJETA 1234XXXXXXXX5678 , COMISION 0,00")).toBe("PANADERIA DEMO, MADRID");
    expect(cleanMerchant("PAGO MOVIL EN GASOLINERA DEMO, TELDE, TARJ. :*5678")).toBe("GASOLINERA DEMO, TELDE");
  });

  it("IBAN: comprueba el dígito de control y se reconstruye desde la cuenta (CCC)", () => {
    expect(validIban("ES19 2100 9999 1100 0012 3456")).toBe("ES1921009999110000123456");
    expect(validIban("ES18 2100 9999 1100 0012 3456")).toBeNull();
    expect(validIban("hola")).toBeNull();
    // Ejemplo público: ES91 2100 0418 4502 0005 1332 (dígitos de control de la cuenta: 45)
    expect(ibanFromCcc("2100", "0418", "0200051332")).toBe("ES9121000418450200051332");
    expect(ibanFromCcc("2100", "9999", "0000123456")).toBe("ES1921009999110000123456");
    expect(ibanFromCcc("21x0", "9999", "0000123456")).toBeNull();
  });
});

describe("extractos: orden, saldo y hora", () => {
  const line = (date: string, amount: string, balance: string | null, n = 0) => ({ line: n, date, amount, balance });

  it("ordena del más antiguo al más reciente, venga como venga", () => {
    const desc = [line("2026-11-03", "-1", "9", 1), line("2026-11-02", "-1", "10", 2), line("2026-11-01", "1", "11", 3)];
    expect(chronological(desc, false).map((l) => l.line)).toEqual([3, 2, 1]);
    expect(chronological([...desc].reverse(), true).map((l) => l.line)).toEqual([3, 2, 1]);
    // Todo el mismo día: decide la cadena de saldos
    const sameDay = [line("2026-11-01", "-1", "9", 1), line("2026-11-01", "-1", "10", 2), line("2026-11-01", "1", "11", 3)];
    expect(chronological(sameDay, false).map((l) => l.line)).toEqual([3, 2, 1]);
  });

  it("detecta saltos de saldo entre días, aunque el banco desordene los movimientos de un día", () => {
    const ok = [line("2026-11-01", "1", "11"), line("2026-11-02", "-3", "6"), line("2026-11-02", "-2", "8")];
    expect(balanceGaps(ok)).toEqual({ checked: 1, gaps: 0 });
    const gap = [line("2026-11-01", "1", "11"), line("2026-11-02", "-1", "7")];
    expect(balanceGaps(gap)).toEqual({ checked: 1, gaps: 1 });
    expect(balanceGaps([line("2026-11-01", "1", null), line("2026-11-02", "1", null)])).toEqual({ checked: 0, gaps: 0 });
  });

  it("hora estable: mediodía UTC más un milisegundo por movimiento anterior del día", () => {
    expect(noonTimestamps([{ date: "2026-11-01" }, { date: "2026-11-01" }, { date: "2026-11-02" }])).toEqual([
      "2026-11-01T12:00:00.000Z",
      "2026-11-01T12:00:00.001Z",
      "2026-11-02T12:00:00.000Z",
    ]);
  });
});
