/**
 * Recordatorios para importar: «Hace 30 días que no importas CaixaBank». Aquí se decide todo sin tocar el
 * sistema (qué cuentas tienen aviso, cuándo sale el siguiente y qué dice); `native/reminders.ts` solo lo
 * programa en Android. El texto se ve en la pantalla de bloqueo: nunca lleva importes, saldos ni números
 * de cuenta.
 *
 * El aviso sale a las 10:00 (hora del móvil) cuando se cumplen N días desde la última importación de la
 * cuenta y, si sigues sin importarla, cada N días más. Importar esa cuenta lo reinicia.
 */
import { accountStatuses } from "./accounts";
import { DEMO_SOURCE } from "./demo";
import type { AccountPref, AppData } from "./types";

export const REMIND_DAY_OPTIONS: readonly number[] = [7, 15, 30, 60, 90];
export const DEFAULT_REMIND_DAYS = 30;
export const REMIND_HOUR = 10;
const MAX_PREFS = 500;

/** Identificadores de notificación: uno estable por cuenta en este rango; el de prueba, justo antes. */
const ID_BASE = 100_000;
const ID_SPAN = 900_000;
export const TEST_REMINDER_ID = ID_BASE - 1;
export const isReminderId = (id: number) => Number.isInteger(id) && id >= ID_BASE && id < ID_BASE + ID_SPAN;

export const validRemindDays = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 365;

const defaultPref = (account: string): AccountPref => ({ account, lastImportAt: null, remind: false, remindDays: DEFAULT_REMIND_DAYS });

export function accountPref(data: AppData, account: string): AccountPref {
  return data.settings.accountPrefs.find((p) => p.account === account) ?? defaultPref(account);
}

function withPrefs(data: AppData, change: ReadonlyMap<string, (p: AccountPref) => AccountPref>): AppData {
  const rest = data.settings.accountPrefs.filter((p) => !change.has(p.account));
  const changed = [...change].map(([account, f]) => f(accountPref(data, account)));
  return { ...data, settings: { ...data.settings, accountPrefs: [...rest, ...changed].slice(-MAX_PREFS) } };
}

/** Activa o desactiva el aviso de una cuenta (los días se guardan igualmente). */
export function setReminder(data: AppData, account: string, remind: boolean, days: number): AppData {
  if (!validRemindDays(days)) throw new Error("Elige cada cuántos días quieres el aviso.");
  return withPrefs(data, new Map([[account, (p: AccountPref) => ({ ...p, remind, remindDays: days })]]));
}

/** Apunta que acabas de importar estas cuentas (aunque no trajeran nada nuevo): el aviso vuelve a contar desde hoy. */
export function recordImport(data: AppData, accounts: Iterable<string>, at: Date): AppData {
  const iso = at.toISOString();
  return withPrefs(data, new Map([...new Set(accounts)].map((a) => [a, (p: AccountPref) => ({ ...p, lastImportAt: iso })])));
}

/** Preferencias guardadas (app o copia de seguridad). Las rotas se descartan: son una comodidad. */
export function readAccountPrefs(raw: unknown): AccountPref[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.slice(0, MAX_PREFS).flatMap((p): AccountPref[] => {
    if (typeof p !== "object" || p === null || Array.isArray(p)) return [];
    const r = p as Record<string, unknown>;
    if (typeof r.account !== "string" || !r.account || r.account.length > 80 || seen.has(r.account)) return [];
    seen.add(r.account);
    const t = typeof r.lastImportAt === "string" && r.lastImportAt.length <= 40 ? Date.parse(r.lastImportAt) : NaN;
    return [
      {
        account: r.account,
        lastImportAt: Number.isFinite(t) ? new Date(t).toISOString() : null,
        remind: r.remind === true,
        remindDays: validRemindDays(r.remindDays) ? r.remindDays : DEFAULT_REMIND_DAYS,
      },
    ];
  });
}

// ---------- Cuándo sale el aviso ----------

const DAY = 86_400_000;
/** Número de día del calendario local (inmune a los cambios de hora). */
const dayNumber = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
const localAt = (day: number) => {
  const u = new Date(day * DAY);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), REMIND_HOUR);
};

/** Primer aviso después de `now`: a las 10:00 del día base + N, 2N, 3N… días. */
export function nextReminder(base: Date, days: number, now: Date): { at: Date; elapsed: number } {
  const b = dayNumber(base);
  let k = Math.max(1, Math.ceil((dayNumber(now) - b) / days));
  if (localAt(b + k * days) <= now) k++;
  return { at: localAt(b + k * days), elapsed: k * days };
}

/** Desde cuándo cuenta: la última importación; sin ella (datos de antes de esta versión), el último movimiento. */
function baseDate(pref: AccountPref, lastDate: string): Date {
  if (pref.lastImportAt) return new Date(pref.lastImportAt);
  const [y, m, d] = lastDate.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

// ---------- Qué dice ----------

const MASKED_NUMBER = /\s*···\s*\d+\s*$/u;

/** Nombre para la pantalla de bloqueo: sin los últimos dígitos de la cuenta, salvo que haga falta para distinguirla. */
export function notificationLabel(account: string, others: readonly string[]): string {
  const short = account.replace(MASKED_NUMBER, "").trim();
  if (!short) return "tu cuenta";
  const clash = others.some((o) => o !== account && o.replace(MASKED_NUMBER, "").trim() === short);
  return clash ? account : short;
}

export const reminderTitle = (elapsed: number, label: string) => `Hace ${elapsed} días que no importas ${label}`;
export const REMINDER_BODY = "Descarga los movimientos de tu banco y compártelos con Cuadre para tenerlo todo al día.";

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return h;
}

export interface PlannedReminder {
  id: number;
  account: string;
  at: Date;
  elapsed: number;
  title: string;
  body: string;
}

/** Avisos que tienen que estar programados ahora mismo: uno por cuenta con aviso activado. */
export function planReminders(data: AppData, now: Date): PlannedReminder[] {
  const prefs = new Map(data.settings.accountPrefs.map((p) => [p.account, p]));
  const active = accountStatuses(data.transactions).filter((s) => s.source !== DEMO_SOURCE && prefs.get(s.account)?.remind);
  const names = active.map((s) => s.account);
  const used = new Set<number>();
  return [...active]
    .sort((a, b) => (a.account < b.account ? -1 : 1))
    .map((s) => {
      const pref = prefs.get(s.account)!;
      // Estable por cuenta; si dos chocaran, la siguiente libre (en orden alfabético, siempre igual)
      let id = ID_BASE + (fnv1a(s.account) % ID_SPAN);
      while (used.has(id)) id = ID_BASE + ((id - ID_BASE + 1) % ID_SPAN);
      used.add(id);
      const { at, elapsed } = nextReminder(baseDate(pref, s.lastDate), pref.remindDays, now);
      return { id, account: s.account, at, elapsed, title: reminderTitle(elapsed, notificationLabel(s.account, names)), body: REMINDER_BODY };
    });
}
