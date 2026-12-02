/** Estado global de la app: datos en memoria + persistencia tras cada cambio. */
import { computed, readonly, ref, shallowRef } from "vue";
import { CsvError, MAX_FILE_BYTES, parseTrCsv } from "./core/csv";
import * as ops from "./core/data";
import { monthsAvailable } from "./core/reports";
import { emptyData, type AppData } from "./core/types";
import { loadData, saveData, shareTextFile, wipeData, type LoadStatus } from "./storage";

const data = shallowRef<AppData>(emptyData());
const ready = ref(false);
const loadStatus = ref<LoadStatus>("empty");
const saveError = ref<string | null>(null);

interface UndoEntry {
  label: string;
  before: AppData;
  after: AppData;
}
const lastUndo = shallowRef<UndoEntry | null>(null);

/**
 * Todas las modificaciones pasan por aquí, en serie: cada una parte del estado ya guardado por la
 * anterior (sin carreras si el usuario toca dos cosas a la vez). Primero se guarda en disco y solo
 * entonces cambia la pantalla: lo que ves es lo que hay guardado.
 */
let lock: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn);
  lock = run.catch(() => undefined);
  return run;
}

async function persist(next: AppData): Promise<void> {
  if (loadStatus.value === "corrupt") {
    throw new Error("Tus datos guardados no se pueden leer. Restaura una copia o empieza de cero desde el aviso.");
  }
  try {
    await saveData(next);
    saveError.value = null;
  } catch (e) {
    saveError.value = `No se pudo guardar en el dispositivo: ${(e as Error).message}`;
    throw new Error(saveError.value);
  }
}

function mutate<T>(fn: (current: AppData) => { next: AppData | null; result: T }, undo?: string): Promise<T> {
  return exclusive(async () => {
    const before = data.value;
    const { next, result } = fn(before);
    if (next) {
      await persist(next);
      data.value = next;
      lastUndo.value = undo ? { label: undo, before, after: next } : null;
    }
    return result;
  });
}
const commit = (op: (d: AppData) => AppData, undo?: string) => mutate((d) => ({ next: op(d), result: undefined }), undo);

/** Deja que la interfaz pinte (p. ej. el indicador de carga) antes de un trabajo síncrono pesado. */
const yieldToUi = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(resolve, 0));
    else setTimeout(resolve, 0);
  });

export interface ImportReport {
  fileName: string;
  inserted: number;
  alreadyThere: number;
  duplicatesInFile: number;
  invalidCount: number;
  invalid: { line: number; reason: string }[];
  unknownTypes: string[];
  demoRemoved: boolean;
  from: string | null;
  to: string | null;
}

export async function readFileText(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new CsvError("El archivo pesa más de 10 MB: no parece un export de movimientos.");
  if (file.size === 0) throw new CsvError("El archivo está vacío.");
  return file.text();
}

export const store = {
  data: computed<AppData>(() => data.value),
  ready: readonly(ready),
  loadStatus: readonly(loadStatus),
  saveError: readonly(saveError),
  lastUndo: computed(() => lastUndo.value?.label ?? null),
  months: computed(() => monthsAvailable(data.value.transactions)),
  hasData: computed(() => data.value.transactions.length > 0),
  isDemo: computed(() => ops.hasDemo(data.value)),

  init() {
    return exclusive(async () => {
      try {
        const r = await loadData();
        data.value = r.data;
        loadStatus.value = r.status;
      } catch {
        loadStatus.value = "corrupt";
      } finally {
        ready.value = true;
      }
    });
  },

  async importCsvText(text: string, fileName = ""): Promise<ImportReport> {
    await yieldToUi();
    const parsed = parseTrCsv(text);
    if (!parsed.rows.length && parsed.invalidCount === 0) {
      throw new CsvError("El archivo no contiene movimientos.");
    }
    return mutate((d) => {
      const demoRemoved = ops.hasDemo(d);
      const base = demoRemoved ? ops.removeDemo(d) : d;
      const out = ops.importRows(base, parsed.rows);
      const dates = parsed.rows.map((r) => r.date).sort();
      const report: ImportReport = {
        fileName,
        inserted: out.inserted,
        alreadyThere: out.skipped,
        duplicatesInFile: parsed.duplicatesInFile,
        invalidCount: parsed.invalidCount,
        invalid: parsed.invalid,
        unknownTypes: out.unknownTypes,
        demoRemoved,
        from: dates[0] ?? null,
        to: dates[dates.length - 1] ?? null,
      };
      return { next: out.inserted || demoRemoved ? out.data : null, result: report };
    });
  },

  setCategory(id: string, category: string, applyToMerchant: boolean): Promise<number> {
    return mutate((d) => {
      const r = ops.setCategory(d, id, category, applyToMerchant);
      return { next: r.data, result: r.updated };
    }, "Categoría cambiada");
  },

  /** markReviewed=false desde el aviso inicial, para poder marcar varias antes de pulsar «Listo». */
  setOwnAccount(cp: { name: string; iban: string }, own: boolean, markReviewed = true) {
    return commit((d) => {
      const next = ops.setOwnAccount(d, cp, own);
      return markReviewed ? ops.markAccountsReviewed(next) : next;
    }, own ? "Marcada como cuenta tuya" : "Ya no es cuenta tuya");
  },

  markAccountsReviewed() {
    return commit(ops.markAccountsReviewed);
  },

  removeRule(pattern: string, category: string) {
    return commit((d) => ops.reclassifyAll(ops.removeRule(d, pattern, category)), "Regla borrada");
  },

  setSellFee(fee: string) {
    return commit((d) => ops.setSellFee(d, fee));
  },

  setPrice(symbol: string, price: string) {
    return commit((d) => ops.setPrice(d, symbol, price), "Precio guardado");
  },

  loadDemo() {
    return commit((d) => ops.loadDemo(d));
  },

  removeDemo() {
    return commit((d) => ops.removeDemo(d));
  },

  /** Deshace el último cambio si nada lo ha modificado desde entonces. */
  undo() {
    return exclusive(async () => {
      const u = lastUndo.value;
      if (!u || data.value !== u.after) {
        lastUndo.value = null;
        throw new Error("Ese cambio ya no se puede deshacer.");
      }
      await persist(u.before);
      data.value = u.before;
      lastUndo.value = null;
    });
  },

  dismissUndo() {
    lastUndo.value = null;
  },

  async exportBackup() {
    const date = new Date().toISOString().slice(0, 10);
    await shareTextFile(`cuadre-copia-${date}.json`, ops.serializeBackup(data.value), "application/json");
  },

  /** Valida antes de tocar nada; si falla, los datos actuales quedan intactos. */
  parseBackup(text: string): AppData {
    return ops.parseBackup(text);
  },

  /** Restaurar también sirve para salir del estado «datos ilegibles». */
  restore(next: AppData) {
    return exclusive(async () => {
      if (loadStatus.value === "corrupt") {
        await wipeData();
        loadStatus.value = "empty";
      }
      await persist(next);
      data.value = next;
      lastUndo.value = null;
    });
  },

  wipe() {
    return exclusive(async () => {
      await wipeData();
      data.value = emptyData();
      loadStatus.value = "empty";
      lastUndo.value = null;
    });
  },

  acknowledgeRecovery() {
    if (loadStatus.value === "recovered") loadStatus.value = "ok";
  },
};
