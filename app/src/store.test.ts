import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppData } from "./core/types";

// Almacenamiento simulado: escrituras lentas para forzar solapamientos
const disk: { saved: AppData | null; fail: boolean; corrupt: boolean } = { saved: null, fail: false, corrupt: false };
vi.mock("./storage", () => ({
  loadData: async () => {
    if (disk.corrupt) return { data: (await import("./core/types")).emptyData(), status: "corrupt" };
    return disk.saved
      ? { data: structuredClone(disk.saved), status: "ok" }
      : { data: (await import("./core/types")).emptyData(), status: "empty" };
  },
  saveData: async (d: AppData) => {
    await new Promise((r) => setTimeout(r, 5));
    if (disk.fail) throw new Error("disco lleno");
    disk.saved = structuredClone(d);
  },
  wipeData: async () => {
    disk.saved = null;
  },
  shareTextFile: async () => undefined,
}));

const CSV = readFileSync(join(__dirname, "core", "__tests__", "fixtures", "sample.csv"), "utf8");
type Store = (typeof import("./store"))["store"];
const bytes = (s: string) => new TextEncoder().encode(s);
async function importText(store: Store, text: string, name = "export.csv") {
  const r = await store.importFile({ name, bytes: bytes(text) });
  if (r.kind !== "report") throw new Error("se esperaba un informe, no un mapeo");
  return r.report;
}

describe("store", () => {
  beforeEach(() => {
    disk.saved = null;
    disk.fail = false;
    disk.corrupt = false;
    vi.resetModules();
  });

  it("modificaciones simultáneas no se pisan", async () => {
    const { store } = await import("./store");
    await store.init();
    await importText(store, CSV);
    await Promise.all([
      store.setPrice("US0000000001", "40"),
      store.setCategory("t-006", "Ocio", true),
      store.setOwnAccount({ name: "EMPRESA SL", iban: "ES0000000000000000000099" }, true),
    ]);
    const saved = disk.saved!;
    expect(saved.prices).toHaveLength(1);
    expect(saved.rules).toHaveLength(1);
    expect(saved.settings.ownIbans).toContain("ES0000000000000000000099");
    expect(store.data.value).toEqual(saved);
  });

  it("si falla el guardado, la pantalla no cambia y se informa", async () => {
    const { store } = await import("./store");
    await store.init();
    await importText(store, CSV);
    disk.fail = true;
    await expect(store.setPrice("US0000000001", "40")).rejects.toThrow(/No se pudo guardar/);
    expect(store.data.value.prices).toHaveLength(0);
    expect(store.saveError.value).toMatch(/disco lleno/);
    disk.fail = false;
    await store.setPrice("US0000000001", "41");
    expect(store.saveError.value).toBeNull();
  });

  it("los datos persisten entre arranques y se pueden borrar", async () => {
    let { store } = await import("./store");
    await store.init();
    await importText(store, CSV);
    vi.resetModules();
    ({ store } = await import("./store"));
    await store.init();
    expect(store.data.value.transactions).toHaveLength(16);
    await store.wipe();
    expect(store.hasData.value).toBe(false);
    expect(disk.saved).toBeNull();
  });

  it("deshacer recupera el estado anterior y solo si nada cambió después", async () => {
    const { store } = await import("./store");
    await store.init();
    await importText(store, CSV);
    const before = store.data.value;
    await store.setCategory("t-006", "Ocio", true);
    expect(store.lastUndo.value).toBe("Categoría cambiada");
    await store.undo();
    expect(store.data.value).toBe(before);
    expect(disk.saved).toEqual(before);
    await store.setCategory("t-006", "Ocio", false);
    await store.setSellFee("2"); // cambio posterior sin deshacer: invalida el anterior
    await expect(store.undo()).rejects.toThrow(/ya no se puede deshacer/);
  });

  it("datos ilegibles: bloquea escrituras hasta restaurar o empezar de cero", async () => {
    disk.corrupt = true;
    const { store } = await import("./store");
    await store.init();
    expect(store.loadStatus.value).toBe("corrupt");
    await expect(importText(store, CSV)).rejects.toThrow(/no se pueden leer/);
    await store.wipe();
    expect(store.loadStatus.value).toBe("empty");
    await importText(store, CSV);
    expect(store.data.value.transactions).toHaveLength(16);
  });

  it("demo: se carga en vacío, se sustituye al importar un CSV real y no mezcla datos", async () => {
    const { store } = await import("./store");
    await store.init();
    await store.loadDemo();
    expect(store.isDemo.value).toBe(true);
    const n = store.data.value.transactions.length;
    expect(n).toBeGreaterThan(80);
    const report = await importText(store, CSV, "export.csv");
    expect(report.demoRemoved).toBe(true);
    expect(report.inserted).toBe(16);
    expect(store.isDemo.value).toBe(false);
    expect(store.data.value.transactions).toHaveLength(16);
    expect(store.data.value.prices).toEqual([]);
    await expect(store.loadDemo()).rejects.toThrow(/app vacía/);
  });

  it("informe de importación con rango de fechas y filas inválidas", async () => {
    const { store } = await import("./store");
    await store.init();
    const bad = CSV + '\n"2026-04-01T10:00:00Z","2026-04-01","DEFAULT","CASH","CARD_TRANSACTION","","X","","","","abc","","","EUR","","","","x","bad-1","","","",""';
    const r = await importText(store, bad, "x.csv");
    expect(r.inserted).toBe(16);
    expect(r.invalidCount).toBe(1);
    expect(r.invalid[0].reason).toMatch(/número no válido/);
    expect(r.from).toBe("2026-01-02");
    expect(r.to).toBe("2026-05-10");
  });

  it("banco desconocido: pide el mapeo; al confirmarlo se importa y el formato se recuerda", async () => {
    const { store } = await import("./store");
    await store.init();
    const csv = "Fecha;Concepto;Importe\n01/11/2026;CAFETERIA;-2,40\n02/11/2026;NOMINA EMPRESA;1.500,00";
    const r = await store.importFile({ name: "banco.csv", bytes: bytes(csv) });
    if (r.kind !== "mapping") throw new Error("se esperaba un mapeo");
    expect(disk.saved).toBeNull(); // preguntar no guarda nada
    const s = r.pending.suggestion;
    const profile = { id: s.id, name: "Banco X", headerRow: s.headerRow, columns: s.columns, dateOrder: s.dateOrder, decimal: s.decimal, createdAt: "2026-12-01T00:00:00.000Z" };
    const report = await store.importMapped(r.pending, profile, true);
    expect(report).toMatchObject({ inserted: 2, profileSaved: "Banco X", account: "Banco X", source: "Banco X" });
    expect(disk.saved!.settings.importProfiles).toEqual([profile]);
    // La próxima vez, directo y sin duplicar lo que ya estaba
    const again = await importText(store, `${csv}\n03/11/2026;PANADERIA;-1,10`, "banco-dic.csv");
    expect(again).toMatchObject({ inserted: 1, alreadyThere: 2 });
    await store.removeImportProfile(profile.id);
    expect(disk.saved!.settings.importProfiles).toEqual([]);
  });

  it("un mapeo que no lee ninguna fila ni importa ni se guarda", async () => {
    const { store } = await import("./store");
    await store.init();
    const r = await store.importFile({ name: "banco.csv", bytes: bytes("Fecha;Concepto;Importe\n01/11/2026;CAFE;-2,40") });
    if (r.kind !== "mapping") throw new Error("se esperaba un mapeo");
    const s = r.pending.suggestion;
    const wrong = { id: s.id, name: "Banco X", headerRow: s.headerRow, columns: { ...s.columns, date: 1 }, dateOrder: s.dateOrder, decimal: s.decimal, createdAt: "2026-12-01T00:00:00.000Z" };
    await expect(store.importMapped(r.pending, wrong, true)).rejects.toThrow(/ninguna fila/);
    expect(disk.saved).toBeNull();
  });

  it("CaixaBank: informe con la cuenta, su IBAN marcado como tuyo y lo que no se reconoce", async () => {
    const { store } = await import("./store");
    await store.init();
    const xlsBytes = new Uint8Array(readFileSync(join(__dirname, "core", "import", "__tests__", "fixtures", "caixabank-ejemplo.xls")));
    const r = await store.importFile({ name: "Movimientos_cuenta.xls", bytes: xlsBytes });
    if (r.kind !== "report") throw new Error("se esperaba un informe");
    expect(r.report).toMatchObject({
      source: "CaixaBank",
      account: "CaixaBank ···3456",
      inserted: 15,
      ownIbansAdded: ["ES1921009999110000123456"],
      unknownTypes: ["Tarjeta"],
      warnings: [],
      from: "2026-11-02",
      to: "2026-11-30",
    });
    expect(disk.saved!.settings.ownIbans).toEqual(["ES1921009999110000123456"]);
  });

  it("el informe avisa de los huecos entre importaciones (los de dentro del archivo los avisa el importador)", async () => {
    const { store } = await import("./store");
    await store.init();
    const csv = readFileSync(join(__dirname, "core", "import", "__tests__", "fixtures", "caixabank-ejemplo.csv")).toString("latin1").split("\r\n");
    const part = (keep: (d: number) => boolean) =>
      new Uint8Array(Buffer.from([...csv.slice(0, 3), ...csv.slice(3).filter((l) => l && keep(Number(l.slice(0, 2))))].join("\r\n"), "latin1"));
    const first = await store.importFile({ name: "a.csv", bytes: part((d) => d <= 12) });
    if (first.kind !== "report") throw new Error("se esperaba un informe");
    expect(first.report.accounts).toEqual([{ account: "CaixaBank ···3456", lastDate: "2026-11-12", withBalance: true, gaps: [] }]);
    const second = await store.importFile({ name: "b.csv", bytes: part((d) => d >= 20) });
    if (second.kind !== "report") throw new Error("se esperaba un informe");
    expect(second.report.accounts[0].gaps).toEqual([{ after: "2026-11-12", before: "2026-11-20" }]);
    expect(second.report.warnings).toEqual([]);
  });

  it("importar apunta cuándo se importó cada cuenta (aunque no traiga nada nuevo) y guarda su recordatorio", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-01T18:00:00Z"));
      const { store } = await import("./store");
      await store.init();
      await importText(store, CSV);
      const accounts = [...new Set(store.data.value.transactions.map((t) => t.account))];
      const pref = (lastImportAt: string, remind = false, remindDays = 30) =>
        accounts.map((account) => ({ account, lastImportAt, remind, remindDays }));
      expect(disk.saved!.settings.accountPrefs).toEqual(pref("2026-12-01T18:00:00.000Z"));
      for (const a of accounts) await store.setReminder(a, true, 15);
      vi.setSystemTime(new Date("2026-12-20T09:00:00Z"));
      const again = await importText(store, CSV);
      expect(again.inserted).toBe(0);
      expect(disk.saved!.settings.accountPrefs).toEqual(pref("2026-12-20T09:00:00.000Z", true, 15));
      expect(store.data.value).toEqual(disk.saved);
      await expect(store.setReminder(accounts[0], true, 0)).rejects.toThrow(/cada cuántos días/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("archivos vacíos o sin movimientos dan error claro", async () => {
    const { store } = await import("./store");
    await store.init();
    await expect(importText(store, CSV.split("\n")[0])).rejects.toThrow(/no contiene movimientos/);
  });
});
