/**
 * Persistencia local en el almacenamiento privado de la app (Directory.Data en Android; IndexedDB en web).
 *
 * Escritura a prueba de cortes: se alterna entre dos ranuras (A/B) con un número de secuencia.
 * Si la app muere a mitad de una escritura, la otra ranura sigue intacta y es la que se carga.
 * La carga distingue «no hay datos» de «hay datos pero no se pueden leer»: lo segundo nunca se
 * trata como una app vacía en silencio.
 */
import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { parseBackup, serializeBackup } from "./core/data";
import { emptyData, type AppData } from "./core/types";

const SLOTS = ["data-a.json", "data-b.json"] as const;
const DIR = Directory.Data;

interface Envelope {
  seq: number;
  data: AppData;
}

type Slot = { kind: "missing" } | { kind: "invalid" } | { kind: "ok"; env: Envelope };

/** empty: primera vez · ok: cargado · recovered: una ranura estaba dañada y se usó la otra · corrupt: nada legible */
export type LoadStatus = "empty" | "ok" | "recovered" | "corrupt";

export interface LoadResult {
  data: AppData;
  status: LoadStatus;
}

let seq = 0;
let queue: Promise<void> = Promise.resolve();

async function exists(path: string): Promise<boolean> {
  try {
    await Filesystem.stat({ path, directory: DIR });
    return true;
  } catch {
    return false;
  }
}

async function readSlot(path: string): Promise<Slot> {
  let text: string;
  try {
    const r = await Filesystem.readFile({ path, directory: DIR, encoding: Encoding.UTF8 });
    text = typeof r.data === "string" ? r.data : await r.data.text();
  } catch {
    // readFile falla igual si no existe que si no se puede leer: stat lo distingue
    return (await exists(path)) ? { kind: "invalid" } : { kind: "missing" };
  }
  try {
    const raw = JSON.parse(text) as { seq?: unknown; data?: unknown };
    if (typeof raw.seq !== "number" || !Number.isSafeInteger(raw.seq) || raw.seq < 0) return { kind: "invalid" };
    // Validación completa: un archivo dañado o manipulado no entra en la app
    return { kind: "ok", env: { seq: raw.seq, data: parseBackup(JSON.stringify(raw.data)) } };
  } catch {
    return { kind: "invalid" };
  }
}

export async function loadData(): Promise<LoadResult> {
  const slots = await Promise.all(SLOTS.map(readSlot));
  const valid = slots.flatMap((s) => (s.kind === "ok" ? [s.env] : [])).sort((a, b) => b.seq - a.seq);
  const invalid = slots.some((s) => s.kind === "invalid");
  const best = valid[0];
  seq = best?.seq ?? 0;
  if (best) return { data: best.data, status: invalid ? "recovered" : "ok" };
  return { data: emptyData(), status: invalid ? "corrupt" : "empty" };
}

/** Guarda en serie (nunca dos escrituras a la vez). */
export function saveData(data: AppData): Promise<void> {
  const job = queue.then(async () => {
    const next = seq + 1;
    const body = `{"seq":${next},"data":${serializeBackup(data)}}`;
    await Filesystem.writeFile({ path: SLOTS[next % 2], directory: DIR, data: body, encoding: Encoding.UTF8 });
    seq = next;
  });
  queue = job.catch(() => undefined);
  return job;
}

export async function wipeData(): Promise<void> {
  await queue;
  for (const path of SLOTS) {
    try {
      await Filesystem.deleteFile({ path, directory: DIR });
    } catch {
      /* no existía */
    }
  }
  seq = 0;
}

/** Comparte/descarga un archivo de texto generado por la app (copia de seguridad). */
export async function shareTextFile(filename: string, content: string, mime: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const { Share } = await import("@capacitor/share");
    const { uri } = await Filesystem.writeFile({
      path: filename,
      directory: Directory.Cache,
      data: content,
      encoding: Encoding.UTF8,
    });
    try {
      await Share.share({ title: filename, files: [uri] });
    } finally {
      // El archivo temporal no se queda en caché con datos financieros
      setTimeout(() => Filesystem.deleteFile({ path: filename, directory: Directory.Cache }).catch(() => undefined), 60_000);
    }
    return;
  }
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
