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
    await store.importCsvText(CSV);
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
    await store.importCsvText(CSV);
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
    await store.importCsvText(CSV);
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
    await store.importCsvText(CSV);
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
    await expect(store.importCsvText(CSV)).rejects.toThrow(/no se pueden leer/);
    await store.wipe();
    expect(store.loadStatus.value).toBe("empty");
    await store.importCsvText(CSV);
    expect(store.data.value.transactions).toHaveLength(16);
  });

  it("demo: se carga en vacío, se sustituye al importar un CSV real y no mezcla datos", async () => {
    const { store } = await import("./store");
    await store.init();
    await store.loadDemo();
    expect(store.isDemo.value).toBe(true);
    const n = store.data.value.transactions.length;
    expect(n).toBeGreaterThan(80);
    const report = await store.importCsvText(CSV, "export.csv");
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
    const r = await store.importCsvText(bad, "x.csv");
    expect(r.inserted).toBe(16);
    expect(r.invalidCount).toBe(1);
    expect(r.invalid[0].reason).toMatch(/número no válido/);
    expect(r.from).toBe("2026-01-02");
    expect(r.to).toBe("2026-05-10");
  });

  it("archivos vacíos o sin movimientos dan error claro", async () => {
    const { store } = await import("./store");
    await store.init();
    await expect(store.importCsvText(CSV.split("\n")[0])).rejects.toThrow(/no contiene movimientos/);
  });
});
