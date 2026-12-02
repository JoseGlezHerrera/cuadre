/**
 * Un único camino para importar, venga el archivo del selector o de «Compartir» desde otra app:
 * importa (o pide el mapeo de columnas) y enseña el resultado. Nada sale del dispositivo.
 */
import { ref } from "vue";
import type { InputFile } from "./core/import/bytes";
import { store, type ImportReport } from "./store";
import { errorText, importReport, notify, pendingMapping, ui } from "./ui";

export const importBusy = ref(false);

export function showImportReport(report: ImportReport) {
  pendingMapping.value = null;
  importReport.value = report;
  if (report.inserted && !store.months.value.includes(ui.month)) ui.month = store.months.value[0] ?? "";
}

/** `read` obtiene los bytes (del selector o del sistema); sus errores se muestran igual que los de importar. */
export async function importFrom(read: () => Promise<InputFile>): Promise<void> {
  if (importBusy.value) {
    notify("Ya hay una importación en marcha.", { kind: "info" });
    return;
  }
  importBusy.value = true;
  try {
    const r = await store.importFile(await read());
    if (r.kind === "mapping") {
      importReport.value = null;
      pendingMapping.value = r.pending;
    } else showImportReport(r.report);
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    importBusy.value = false;
  }
}
