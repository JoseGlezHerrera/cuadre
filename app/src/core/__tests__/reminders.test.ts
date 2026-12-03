import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importParsed, loadDemo, parseBackup, removeDemo, serializeBackup } from "../data";
import { analyzeFile } from "../import/index";
import type { ImportParse } from "../import/types";
import {
  DEFAULT_REMIND_DAYS,
  REMINDER_BODY,
  TEST_REMINDER_ID,
  accountPref,
  isReminderId,
  nextReminder,
  notificationLabel,
  planReminders,
  readAccountPrefs,
  recordImport,
  setReminder,
} from "../reminders";
import { emptyData, type AppData } from "../types";

const FIX = join(__dirname, "..", "import", "__tests__", "fixtures");
const parsed = async (name: string) => {
  const a = await analyzeFile({ name, bytes: new Uint8Array(readFileSync(join(FIX, name))) }, []);
  if (a.kind !== "parsed") throw new Error("se esperaba un banco conocido");
  return a.parse;
};
const load = (...ps: ImportParse[]) => ps.reduce<AppData>((d, p) => importParsed(d, p).data, emptyData());
const CAIXA = "CaixaBank ···3456";
/** Fecha y hora locales (los avisos van en la hora del móvil). */
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);
const parts = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];

describe("cuándo sale el siguiente aviso", () => {
  const base = local(2026, 12, 3, 18, 30); // importaste el 3 de diciembre por la tarde

  it("a las 10:00 cuando se cumplen los días, y cada N días más si sigues sin importar", () => {
    expect(nextReminder(base, 30, local(2026, 12, 3, 19))).toMatchObject({ elapsed: 30 });
    expect(parts(nextReminder(base, 30, local(2026, 12, 3, 19)).at)).toEqual([2027, 1, 2, 10, 0]);
    expect(parts(nextReminder(base, 30, local(2027, 1, 2, 9, 59)).at)).toEqual([2027, 1, 2, 10, 0]);
    // Ya salió el de los 30 días: el siguiente, a los 60
    const later = nextReminder(base, 30, local(2027, 1, 2, 10, 0));
    expect([parts(later.at), later.elapsed]).toEqual([[2027, 2, 1, 10, 0], 60]);
    expect(nextReminder(base, 30, local(2027, 1, 20)).elapsed).toBe(60);
    expect(parts(nextReminder(base, 7, local(2026, 12, 3, 19)).at)).toEqual([2026, 12, 10, 10, 0]);
  });

  it("siempre en el futuro, aunque la fecha base lo esté (reloj cambiado, copia de otro móvil)", () => {
    const now = local(2026, 12, 1, 12);
    const r = nextReminder(local(2026, 12, 20, 12), 15, now);
    expect(r.at > now).toBe(true);
    expect(parts(r.at)).toEqual([2027, 1, 4, 10, 0]);
  });

  it("los cambios de hora no lo mueven de las 10:00", () => {
    const tz = process.env.TZ;
    process.env.TZ = "Europe/Madrid";
    try {
      // El 25 de octubre de 2026 se atrasa la hora en España; el 28 de marzo de 2027, se adelanta
      expect(local(2026, 10, 20, 10).getTimezoneOffset()).not.toBe(local(2026, 10, 30, 10).getTimezoneOffset());
      expect(parts(nextReminder(local(2026, 10, 10, 20), 30, local(2026, 10, 11)).at)).toEqual([2026, 11, 9, 10, 0]);
      expect(parts(nextReminder(local(2027, 3, 15, 8), 15, local(2027, 3, 16)).at)).toEqual([2027, 3, 30, 10, 0]);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });
});

describe("qué avisos hay que programar", () => {
  it("solo las cuentas con el aviso activado, contando desde su última importación", async () => {
    const n26 = await parsed("n26-ejemplo.csv");
    let d = load(await parsed("caixabank-ejemplo.xls"), n26);
    d = recordImport(d, [CAIXA], local(2026, 12, 1, 18));
    d = setReminder(setReminder(d, CAIXA, true, 30), "N26 · Viaje", false, 15);
    const plan = planReminders(d, local(2026, 12, 2, 9));
    expect(plan.map((p) => [p.account, parts(p.at), p.elapsed])).toEqual([[CAIXA, [2026, 12, 31, 10, 0], 30]]);
    // Sin fecha de importación (datos de antes de los avisos), cuenta desde el último movimiento
    const n = planReminders(setReminder(d, "N26", true, 15), local(2026, 12, 2, 9)).find((p) => p.account === "N26")!;
    expect([parts(n.at), n.elapsed]).toEqual([[2026, 12, 4, 10, 0], 15]); // último movimiento: 19 nov
  });

  it("en la pantalla de bloqueo, ni importes ni saldos ni número de cuenta", async () => {
    let d = load(await parsed("caixabank-ejemplo.xls"), await parsed("n26-ejemplo.csv"));
    for (const a of [CAIXA, "N26", "N26 · Viaje"]) d = setReminder(d, a, true, 30);
    const plan = planReminders(d, local(2026, 12, 2, 9));
    expect(plan.map((p) => p.title).sort()).toEqual([
      "Hace 30 días que no importas CaixaBank",
      "Hace 30 días que no importas N26",
      "Hace 30 días que no importas N26 · Viaje",
    ]);
    for (const p of plan) {
      expect(p.title).not.toMatch(/€|saldo|···|\d{4}|\d[.,]\d/i);
      expect(p.body).toBe(REMINDER_BODY);
      expect(p.body).not.toMatch(/\d|€/);
    }
  });

  it("dos cuentas del mismo banco: entonces sí hacen falta los últimos dígitos para distinguirlas", () => {
    expect(notificationLabel(CAIXA, [CAIXA, "N26"])).toBe("CaixaBank");
    expect(notificationLabel(CAIXA, [CAIXA, "CaixaBank ···9999"])).toBe(CAIXA);
    expect(notificationLabel("Revolut · Savings", ["Revolut"])).toBe("Revolut · Savings");
    expect(notificationLabel("···1234", [])).toBe("tu cuenta");
  });

  it("identificadores estables por cuenta, distintos y fuera del de prueba", async () => {
    let d = load(await parsed("caixabank-ejemplo.xls"), await parsed("n26-ejemplo.csv"));
    for (const a of [CAIXA, "N26", "N26 · Viaje"]) d = setReminder(d, a, true, 30);
    const ids = planReminders(d, local(2026, 12, 2)).map((p) => [p.account, p.id] as const);
    expect(new Set(ids.map(([, id]) => id)).size).toBe(3);
    expect(ids.every(([, id]) => isReminderId(id) && id !== TEST_REMINDER_ID)).toBe(true);
    // Desactivar otra cuenta no cambia el de esta
    const again = planReminders(setReminder(d, "N26", false, 30), local(2026, 12, 2));
    expect(again.find((p) => p.account === CAIXA)!.id).toBe(ids.find(([a]) => a === CAIXA)![1]);
    expect(isReminderId(TEST_REMINDER_ID)).toBe(false);
  });

  it("la cuenta de ejemplo nunca avisa, y quitar el ejemplo olvida sus preferencias", () => {
    const demo = loadDemo(emptyData(), local(2026, 12, 1));
    const account = demo.transactions[0].account;
    const on = setReminder(demo, account, true, 7);
    expect(planReminders(on, local(2026, 12, 2))).toEqual([]);
    expect(removeDemo(on).settings.accountPrefs).toEqual([]);
  });
});

describe("preferencias de cada cuenta", () => {
  it("importar apunta la fecha sin tocar el aviso; los días tienen que ser razonables", () => {
    const d = setReminder(emptyData(), CAIXA, true, 15);
    const at = new Date("2026-12-01T18:00:00Z");
    const after = recordImport(d, [CAIXA, "N26", CAIXA], at);
    expect(accountPref(after, CAIXA)).toEqual({ account: CAIXA, lastImportAt: at.toISOString(), remind: true, remindDays: 15 });
    expect(accountPref(after, "N26")).toEqual({ account: "N26", lastImportAt: at.toISOString(), remind: false, remindDays: DEFAULT_REMIND_DAYS });
    expect(after.settings.accountPrefs).toHaveLength(2);
    expect(d.settings.accountPrefs).toHaveLength(1); // sin mutar el original
    for (const bad of [0, 366, 2.5, Number.NaN]) expect(() => setReminder(d, CAIXA, true, bad)).toThrow(/cada cuántos días/);
  });

  it("viajan en la copia de seguridad; las copias antiguas no las traen y lo roto se descarta", async () => {
    let d = load(await parsed("caixabank-ejemplo.xls"));
    d = setReminder(recordImport(d, [CAIXA], new Date("2026-12-01T18:00:00Z")), CAIXA, true, 60);
    expect(parseBackup(serializeBackup(d)).settings.accountPrefs).toEqual(d.settings.accountPrefs);

    const old = JSON.parse(serializeBackup(d));
    delete old.settings.accountPrefs;
    expect(parseBackup(JSON.stringify(old)).settings.accountPrefs).toEqual([]);

    expect(
      readAccountPrefs([
        { account: CAIXA, lastImportAt: "no es una fecha", remind: "sí", remindDays: 9999 },
        { account: CAIXA, remind: true }, // repetida
        { account: "x".repeat(81) },
        { account: "" },
        null,
        "texto",
        [],
        { account: "N26", lastImportAt: "2026-11-30T10:00:00+01:00", remind: true, remindDays: 7 },
      ]),
    ).toEqual([
      { account: CAIXA, lastImportAt: null, remind: false, remindDays: DEFAULT_REMIND_DAYS },
      { account: "N26", lastImportAt: "2026-11-30T09:00:00.000Z", remind: true, remindDays: 7 },
    ]);
    expect(readAccountPrefs({ length: 3 })).toEqual([]);
  });
});
