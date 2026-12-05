/** Estado global de la app: datos en memoria + persistencia tras cada cambio. */
import { computed, readonly, ref, shallowRef } from "vue";
import { accountStatuses } from "./core/accounts";
import * as ops from "./core/data";
import { ImportError, MAX_FILE_BYTES, type InputFile } from "./core/import/bytes";
import { parseWithProfile, type MappingSuggestion } from "./core/import/generic";
import { deviceIsoDate } from "./core/market/dates";
import { addWatch, clearOverride, removeWatch, setMarketEnabled, setOverride } from "./core/market/settings";
import type { Listing } from "./core/market/types";
import * as plans from "./core/plans/plans";
import { analyzeFile } from "./core/import/index";
import type { BalanceBreak } from "./core/import/statement";
import type { ImportParse, Table } from "./core/import/types";
import { recordImport, setReminder } from "./core/reminders";
import { monthsAvailable } from "./core/reports";
import { emptyData, type AppData, type ImportProfile } from "./core/types";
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

/** Identificador aleatorio corto (planes): 10 caracteres hexadecimales. */
function randomId(): string {
  const b = new Uint8Array(5);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** Deja que la interfaz pinte (p. ej. el indicador de carga) antes de un trabajo síncrono pesado. */
const yieldToUi = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(resolve, 0));
    else setTimeout(resolve, 0);
  });

export interface ImportReport {
  fileName: string;
  source: string; // «Trade Republic», «CaixaBank», el nombre de un formato guardado
  account: string;
  inserted: number;
  alreadyThere: number;
  duplicatesInFile: number;
  invalidCount: number;
  invalid: { line: number; reason: string }[];
  unknownTypes: string[];
  warnings: string[];
  ownIbansAdded: string[];
  newAccount: boolean;
  profileSaved: string | null;
  /** Cuentas del archivo: hasta cuándo están al día y huecos entre lo que ya había y lo nuevo. */
  accounts: { account: string; lastDate: string; withBalance: boolean; gaps: BalanceBreak[] }[];
  demoRemoved: boolean;
  from: string | null;
  to: string | null;
  /** Compras estimadas de tus planes sustituidas por las reales del archivo. */
  planReplaced: number;
  /** Estimadas que no casan con nada del archivo (que cubría su fecha): para que decidas en Cartera. */
  planDisputed: number;
  /** Compras que apuntaste a mano y que no están en el archivo (siguen como estimadas). */
  manualUnmatched: number;
}

/** Archivo que necesita que el usuario diga qué es cada columna. */
export interface PendingMapping {
  fileName: string;
  table: Table;
  suggestion: MappingSuggestion;
}
export type ImportResult = { kind: "report"; report: ImportReport } | { kind: "mapping"; pending: PendingMapping };

function checkFileSize(size: number) {
  if (size > MAX_FILE_BYTES) throw new ImportError("El archivo pesa más de 10 MB: no parece un export de movimientos.");
  if (size === 0) throw new ImportError("El archivo está vacío.");
}

/** Copias de seguridad (JSON). */
export async function readFileText(file: File): Promise<string> {
  checkFileSize(file.size);
  return file.text();
}

/** Movimientos: los bytes tal cual; el importador decide la codificación y el formato por el contenido. */
export async function readFileBytes(file: File): Promise<InputFile> {
  checkFileSize(file.size);
  return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

function commitImport(parsed: ImportParse, fileName: string, profile: ImportProfile | null): Promise<ImportReport> {
  if (!parsed.rows.length && parsed.invalidCount === 0) throw new ImportError("El archivo no contiene movimientos.");
  return mutate((d) => {
    const demoRemoved = ops.hasDemo(d);
    let base = demoRemoved ? ops.removeDemo(d) : d;
    if (profile) base = ops.saveProfile(base, profile);
    const before = new Set(base.transactions.map((t) => t.id));
    const imported = ops.importParsed(base, parsed);
    // Cuentas del archivo: importadas hoy (aunque no trajeran nada nuevo), así su recordatorio vuelve a contar
    const inFile = new Set(parsed.rows.map((r) => r.account));
    // Planes: cada compra estimada que llega de verdad en el archivo se sustituye por la real (nunca ambas)
    const ranges = [...inFile].map((account) => {
      const ds = parsed.rows.filter((r) => r.account === account).map((r) => r.date).sort();
      return { account, from: ds[0], to: ds[ds.length - 1] };
    });
    const rec = plans.reconcile(imported.data, ranges);
    const out = { ...imported, data: inFile.size ? recordImport(rec.data, inFile, new Date()) : rec.data };
    // Conceptos desconocidos: solo los de movimientos nuevos que no han resultado ser traspasos entre tus cuentas
    const kindById = new Map(out.data.transactions.map((t) => [t.id, t.kind]));
    const fresh = parsed.rows.filter((r) => !before.has(r.id));
    const unknownTypes = parsed.unknownTypes.filter((u) => fresh.some((r) => r.sourceType === u && kindById.get(r.id) !== "interno"));
    const dates = parsed.rows.map((r) => r.date).sort();
    // Huecos de saldo entre importaciones (los de dentro del archivo ya los avisa el importador)
    const accounts = accountStatuses(out.data.transactions)
      .filter((s) => parsed.rows.some((r) => r.account === s.account))
      .map((s) => {
        const own = parsed.rows.filter((r) => r.account === s.account).map((r) => r.date).sort();
        const [lo, hi] = [own[0], own[own.length - 1]];
        return { account: s.account, lastDate: s.lastDate, withBalance: s.withBalance, gaps: s.gaps.filter((g) => g.after < lo || g.before > hi) };
      });
    const report: ImportReport = {
      fileName,
      source: parsed.source,
      account: parsed.account,
      inserted: out.inserted,
      alreadyThere: out.skipped,
      duplicatesInFile: parsed.duplicatesInFile,
      invalidCount: parsed.invalidCount,
      invalid: parsed.invalid,
      unknownTypes,
      warnings: parsed.warnings,
      ownIbansAdded: out.ownIbansAdded,
      newAccount: out.newAccount,
      profileSaved: profile?.name ?? null,
      accounts,
      demoRemoved,
      from: dates[0] ?? null,
      to: dates[dates.length - 1] ?? null,
      planReplaced: rec.replaced,
      planDisputed: rec.disputed.length,
      manualUnmatched: rec.manualUnmatched.length,
    };
    const changed = out.inserted > 0 || demoRemoved || !!profile || out.ownIbansAdded.length > 0 || inFile.size > 0 || rec.data !== imported.data;
    return { next: changed ? out.data : null, result: report };
  });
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

  /**
   * Cualquier archivo de movimientos (selector o «Compartir»): se importa directamente si es de un banco
   * conocido o de un formato guardado; si no, devuelve lo necesario para preguntar qué es cada columna.
   */
  async importFile(file: InputFile): Promise<ImportResult> {
    await yieldToUi();
    const a = await analyzeFile(file, data.value.settings.importProfiles);
    if (a.kind === "mapping") return { kind: "mapping", pending: { fileName: file.name, table: a.table, suggestion: a.suggestion } };
    return { kind: "report", report: await commitImport(a.parse, file.name, null) };
  },

  /** Importa con el mapeo elegido por el usuario y, si quiere, lo recuerda para la próxima vez. */
  async importMapped(pending: PendingMapping, profile: ImportProfile, remember: boolean): Promise<ImportReport> {
    await yieldToUi();
    const parsed = parseWithProfile(pending.table, profile, profile.headerRow);
    if (!parsed.rows.length && parsed.invalidCount) {
      // Un mapeo que no lee nada no se guarda: se pide corregirlo
      throw new ImportError(`Con estas columnas no se puede leer ninguna fila (${parsed.invalid[0].reason}). Revisa el mapeo.`);
    }
    return commitImport(parsed, pending.fileName, remember ? profile : null);
  },

  removeImportProfile(id: string) {
    return commit((d) => ops.removeProfile(d, id), "Formato olvidado");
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

  /** Recordatorio de una cuenta (el permiso de notificaciones se pide antes, desde la pantalla). */
  setReminder(account: string, remind: boolean, days: number) {
    return commit((d) => setReminder(d, account, remind, days));
  },

  setSellFee(fee: string) {
    return commit((d) => ops.setSellFee(d, fee));
  },

  setPrice(symbol: string, price: string) {
    return commit((d) => ops.setPrice(d, symbol, price), "Precio guardado");
  },

  /** Cotizaciones en línea: encenderlas guarda cuándo viste qué se envía (sin eso no se encienden nunca). */
  setMarketEnabled(on: boolean) {
    return commit((d) => setMarketEnabled(d, on, new Date()));
  },

  // ---------- Planes de inversión ----------

  createPlan(input: plans.PlanInput) {
    const id = `plan-${randomId()}`;
    return mutate((d) => ({ next: plans.createPlan(d, input, new Date(), id), result: id }));
  },
  editPlan(id: string, changes: { amount: string; day: number }) {
    return commit((d) => plans.editPlan(d, id, changes, deviceIsoDate(new Date())));
  },
  pausePlan(id: string) {
    return commit((d) => plans.pausePlan(d, id, deviceIsoDate(new Date())), "Plan en pausa");
  },
  resumePlan(id: string) {
    return commit((d) => plans.resumePlan(d, id, deviceIsoDate(new Date())));
  },
  deletePlan(id: string) {
    return commit((d) => plans.deletePlan(d, id, deviceIsoDate(new Date()), new Date()), "Plan borrado");
  },
  /**
   * Apunta las compras estimadas (con el precio de su día) y da por hechas las que ya tienen compra real.
   * Se recalcula dentro de la escritura: si otra cosa ya las apuntó, no se duplican.
   */
  applyPlanRuns(covered: readonly plans.PlanRun[], priced: readonly { run: plans.PlanRun; price: string; manual?: boolean }[]) {
    return mutate((d) => {
      const today = deviceIsoDate(new Date());
      const fresh = plans.dueRuns(d, today);
      const due = new Set(fresh.due.map((r) => plans.runTxId(r.planId, r.key)));
      const stillCovered = covered.filter((r) => fresh.covered.some((c) => c.planId === r.planId && c.key === r.key));
      const classOf = (isin: string) => d.transactions.find((t) => t.symbol === isin && t.op === "buy" && t.assetClass)?.assetClass ?? "";
      const rows = priced
        .filter((p) => due.has(plans.runTxId(p.run.planId, p.run.key)))
        .map((p) => plans.estimateTx(p.run, p.price, { assetClass: classOf(p.run.isin), manual: p.manual }));
      if (!rows.length && !stillCovered.length) return { next: null, result: 0 };
      const next = ops.importRows(plans.closeRuns(d, stillCovered), rows).data;
      return { next, result: rows.length };
    });
  },
  /** «Apuntar una compra» desde el buscador: estimada hasta que el CSV del bróker traiga la real. */
  addManualBuy(input: plans.ManualBuyInput) {
    const id = randomId();
    return commit((d) => ops.importRows(d, [plans.manualBuyTx(d, input, id, deviceIsoDate(new Date()))]).data, "Compra apuntada");
  },
  /** Quitar una compra estimada (de un plan: no se volverá a apuntar). */
  removeEstimate(txId: string) {
    return commit((d) => plans.removeEstimate(d, txId), "Compra estimada quitada");
  },

  // ---------- Lista de seguimiento ----------

  watch(l: Pick<Listing, "code" | "name" | "isin" | "currency" | "type">) {
    return commit((d) => addWatch(d, l, new Date()));
  },
  unwatch(code: string) {
    return commit((d) => removeWatch(d, code));
  },

  resolvePlanDispute(planId: string, key: string, decision: "keep" | "drop" | { realTxId: string }) {
    return commit((d) => plans.resolveDispute(d, planId, key, decision), decision === "keep" ? undefined : "Compra estimada quitada");
  },

  /** Cotización de un valor: un listado concreto, ninguna («sin precio automático») o la automática. */
  setInstrument(isin: string, choice: Pick<Listing, "code" | "currency" | "name"> | null | "auto") {
    return commit((d) => (choice === "auto" ? clearOverride(d, isin) : setOverride(d, isin, choice, new Date())), "Cotización cambiada");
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
