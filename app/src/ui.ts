/** Estado de interfaz compartido: pestaña (con ruta en el hash), avisos, confirmaciones y formato. */
import { computed, reactive, ref, shallowRef, watch } from "vue";
import type { IconName } from "./icons";
import type { ImportReport, PendingMapping } from "./store";

export const TABS = ["resumen", "movimientos", "cartera", "renta", "ajustes"] as const;
export type Tab = (typeof TABS)[number];
const isTab = (v: string): v is Tab => (TABS as readonly string[]).includes(v);

export const ui = reactive({
  tab: "resumen" as Tab,
  month: "",
  year: new Date().getFullYear(),
  /** Filtro de categoría de Movimientos (se fija al tocar una categoría en Resumen) */
  category: "",
});

/** Abre Movimientos filtrado por una categoría del mes seleccionado. */
export function openCategory(category: string) {
  ui.category = category;
  ui.tab = "movimientos";
  window.scrollTo({ top: 0 });
}

// ---------- Rutas: #/cartera abre esa sección; cualquier otra cosa, el resumen ----------
export function tabFromHash(hash: string): Tab {
  let v = hash.replace(/^#\/?/, "");
  try {
    v = decodeURIComponent(v);
  } catch {
    return "resumen"; // %-codificación inválida (p. ej. «#/%E0%A4%A»): nunca debe tumbar la app
  }
  v = v.trim().toLowerCase();
  return isTab(v) ? v : "resumen";
}
export function initRouting() {
  ui.tab = tabFromHash(window.location.hash);
  // replaceState: cambiar de pestaña no crea historial (el botón atrás de Android lo gestiona la app)
  watch(
    () => ui.tab,
    (t) => {
      const target = `#/${t}`;
      if (window.location.hash !== target) history.replaceState(history.state, "", target);
    },
    { immediate: true },
  );
  window.addEventListener("hashchange", () => {
    ui.tab = tabFromHash(window.location.hash);
  });
}

// ---------- Aviso inferior (snackbar): uno cada vez, con acción opcional ----------
export interface SnackAction {
  label: string;
  run: () => unknown;
}
export interface Snack {
  id: number;
  text: string;
  kind: "ok" | "error" | "info";
  action?: SnackAction;
}
export const snack = shallowRef<Snack | null>(null);
let snackId = 0;
let snackTimer: ReturnType<typeof setTimeout> | undefined;
export function notify(text: string, opts: { kind?: Snack["kind"]; action?: SnackAction; ms?: number } = {}) {
  const id = ++snackId;
  snack.value = { id, text, kind: opts.kind ?? "ok", action: opts.action };
  clearTimeout(snackTimer);
  const ms = opts.ms ?? (opts.action ? 7000 : opts.kind === "error" ? 8000 : 4000);
  snackTimer = setTimeout(() => {
    if (snack.value?.id === id) snack.value = null;
  }, ms);
}
export function dismissSnack() {
  clearTimeout(snackTimer);
  snack.value = null;
}
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------- Importación: archivo pendiente de mapear y resultado (cada uno en su hoja) ----------
export const importReport = shallowRef<ImportReport | null>(null);
export const pendingMapping = shallowRef<PendingMapping | null>(null);

// ---------- Confirmación (sin window.confirm) ----------
export interface ConfirmState {
  title: string;
  body: string;
  confirm: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}
export const confirmState = ref<ConfirmState | null>(null);
export function confirmDialog(opts: { title: string; body: string; confirm: string; danger?: boolean }): Promise<boolean> {
  confirmState.value?.resolve(false);
  return new Promise((resolve) => {
    confirmState.value = {
      title: opts.title,
      body: opts.body,
      confirm: opts.confirm,
      danger: !!opts.danger,
      resolve: (ok) => {
        confirmState.value = null;
        resolve(ok);
      },
    };
  });
}

// ---------- Capas abiertas (hojas/diálogos) para el botón atrás de Android ----------
const closers = ref<(() => void)[]>([]);
export const openLayers = computed(() => closers.value.length + (confirmState.value ? 1 : 0));
export function registerCloser(fn: () => void) {
  closers.value = [...closers.value, fn];
  return () => {
    closers.value = closers.value.filter((f) => f !== fn);
  };
}
/** Cierra la hoja o diálogo superior. Devuelve false si no había ninguno. */
export function closeTop(): boolean {
  if (confirmState.value) {
    confirmState.value.resolve(false);
    return true;
  }
  const top = closers.value[closers.value.length - 1];
  if (top) {
    top();
    return true;
  }
  return false;
}

// ---------- Formato ----------
const eurFmt = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
const eurSigned = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", signDisplay: "exceptZero" });
const numFmt = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clean = (n: number) => (Object.is(n, -0) || Math.abs(n) < 0.005 ? 0 : n);
export const fmt = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : eurFmt.format(clean(n)));
export const fmtSigned = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n) ? "—" : eurSigned.format(clean(n));
/** Parte entera y decimal por separado, para el tratamiento tipográfico de las cifras grandes. */
export function splitEur(n: number): { sign: string; int: string; dec: string } {
  const v = clean(n);
  const [int, dec = "00"] = numFmt.format(Math.abs(v)).split(",");
  return { sign: v < 0 ? "−" : v > 0 ? "+" : "", int, dec };
}
export const pct = (n: number | null | undefined, digits = 1) =>
  n == null || !Number.isFinite(n)
    ? "—"
    : `${(n * 100).toLocaleString("es-ES", { maximumFractionDigits: digits, minimumFractionDigits: digits })}\u00a0%`;
export const shares = (s: string) => Number(s).toLocaleString("es-ES", { maximumFractionDigits: 6 });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const monthLabel = (m: string) =>
  m ? cap(new Date(`${m}-15T12:00:00Z`).toLocaleDateString("es-ES", { month: "long", year: "numeric", timeZone: "UTC" })) : "";
export const monthShort = (m: string) =>
  cap(new Date(`${m}-15T12:00:00Z`).toLocaleDateString("es-ES", { month: "short", timeZone: "UTC" }).replace(".", ""));
export const dayLabel = (d: string) =>
  cap(new Date(`${d}T12:00:00Z`).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }));
/** «30 nov» (con el año si no es el actual). */
export const dayMonth = (d: string, today = new Date()) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("es-ES", {
    day: "numeric",
    month: "short",
    ...(d.slice(0, 4) === String(today.getFullYear()) ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
export const dateShort = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const maskIban = (iban: string) => (iban.length > 8 ? `${iban.slice(0, 4)} •••• ${iban.slice(-4)}` : iban);

export const CATEGORY_ICON: Record<string, IconName> = {
  Supermercado: "cart",
  Restauración: "cup",
  Compras: "bag",
  Transporte: "car",
  "Hogar y suministros": "home",
  "Suscripciones y digital": "repeat",
  Salud: "heart",
  Ocio: "ticket",
  Deporte: "dumbbell",
  Viajes: "plane",
  Tecnología: "cpu",
  Efectivo: "cash",
  Comisiones: "percent",
  Transferencias: "arrows",
  Otros: "dots",
  "Nómina e ingresos": "briefcase",
  Intereses: "percent",
  Dividendos: "coins",
  "Otros ingresos": "plus",
  Inversión: "trend",
  Interno: "swap",
};
export const categoryIcon = (c: string): IconName => CATEGORY_ICON[c] ?? "dots";
