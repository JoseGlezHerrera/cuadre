import type { LocalNotificationSchema, PendingLocalNotificationSchema } from "@capacitor/local-notifications";
import { describe, expect, it, vi } from "vitest";
import { recordImport, setReminder, TEST_REMINDER_ID } from "../core/reminders";
import { emptyData, type AppData, type Tx } from "../core/types";
import { createReminders, type NotificationsApi } from "./reminders";

const tx = (account: string, date: string, id: string): Tx =>
  ({ id, account, date, ts: `${date}T12:00:00.000Z`, source: "caixabank", balance: null, amount: "-1", fee: null, tax: null }) as Tx;
const data = (...accounts: string[]): AppData => ({
  ...emptyData(),
  transactions: accounts.map((a, i) => tx(a, "2026-11-30", `t${i}`)),
});
const NOW = new Date(2026, 11, 2, 9); // 2 dic 2026, 9:00 (hora local)

/** Plugin simulado: guarda lo programado como lo haría el de verdad. */
function fakeApi(display = "granted") {
  const pending = new Map<number, PendingLocalNotificationSchema>();
  const api = {
    display,
    onAsk: display,
    pending,
    scheduled: [] as LocalNotificationSchema[],
    checkPermissions: vi.fn(async () => ({ display: api.display })),
    requestPermissions: vi.fn(async () => ({ display: (api.display = api.onAsk) })),
    getPending: vi.fn(async () => ({ notifications: [...pending.values()] })),
    cancel: vi.fn(async ({ notifications }: { notifications: { id: number }[] }) => {
      for (const n of notifications) pending.delete(n.id);
    }),
    schedule: vi.fn(async ({ notifications }: { notifications: LocalNotificationSchema[] }) => {
      for (const n of notifications) {
        api.scheduled.push(n);
        pending.set(n.id, { id: n.id, title: n.title, body: n.body, extra: n.extra });
      }
      return { notifications: notifications.map((n) => ({ id: n.id })) };
    }),
    createChannel: vi.fn(async () => undefined),
  };
  return api;
}
const make = (api: ReturnType<typeof fakeApi>, supported = true) =>
  createReminders(api as unknown as NotificationsApi, () => supported, () => NOW);
const withReminder = (d: AppData, account: string, days = 30) => setReminder(d, account, true, days);

describe("recordatorios en Android", () => {
  it("en la web no hace nada", async () => {
    const api = fakeApi();
    const r = make(api, false);
    await r.sync(withReminder(data("CaixaBank ···3456"), "CaixaBank ···3456"));
    expect(await r.refresh()).toBe("unsupported");
    expect(await r.ask()).toBe("unsupported");
    expect(r.state.value).toBe("unsupported");
    for (const f of [api.checkPermissions, api.requestPermissions, api.getPending, api.schedule, api.cancel]) expect(f).not.toHaveBeenCalled();
  });

  it("al abrir la app solo consulta el permiso: nunca lo pide, y sin él no programa nada", async () => {
    const api = fakeApi("prompt");
    api.pending.set(123_456, { id: 123_456, title: "viejo", body: "", extra: { sig: "x" } });
    api.pending.set(7, { id: 7, title: "de otra cosa", body: "" });
    const r = make(api);
    await r.sync(withReminder(data("CaixaBank ···3456"), "CaixaBank ···3456"));
    expect(api.requestPermissions).not.toHaveBeenCalled();
    expect(api.schedule).not.toHaveBeenCalled();
    // Lo que hubiera programado de antes se quita; lo que no es suyo, no se toca
    expect([...api.pending.keys()]).toEqual([7]);
    expect(r.state.value).toBe("prompt");
  });

  it("con permiso, un aviso por cuenta: inexacto, en su canal, a las 10:00 y sin números de cuenta", async () => {
    const api = fakeApi();
    const r = make(api);
    let d = data("CaixaBank ···3456", "N26", "Revolut");
    d = withReminder(withReminder(recordImport(d, ["CaixaBank ···3456"], new Date(2026, 11, 1, 18)), "CaixaBank ···3456"), "N26", 7);
    await r.sync(d);
    expect(api.scheduled).toHaveLength(2);
    const caixa = api.scheduled.find((n) => n.title.includes("CaixaBank"))!;
    expect(caixa).toMatchObject({
      title: "Hace 30 días que no importas CaixaBank",
      channelId: "recordatorios",
      isExactNotification: false,
      autoCancel: true,
      schedule: { allowWhileIdle: true },
    });
    expect(caixa.schedule!.at).toEqual(new Date(2026, 11, 31, 10));
    expect(caixa.title + caixa.body).not.toMatch(/3456|€/);
    expect(api.scheduled.find((n) => n.title.includes("N26"))!.schedule!.at).toEqual(new Date(2026, 11, 7, 10));
    expect(api.createChannel).toHaveBeenCalledTimes(1);
    expect(api.createChannel.mock.calls[0]).toEqual([expect.objectContaining({ id: "recordatorios", importance: 3, visibility: 0 })]);
    expect(api.requestPermissions).not.toHaveBeenCalled();
  });

  it("volver a cuadrar sin cambios no reprograma nada; los cambios, solo lo que cambia", async () => {
    const api = fakeApi();
    const r = make(api);
    const d = withReminder(withReminder(data("CaixaBank ···3456", "N26"), "CaixaBank ···3456"), "N26");
    await r.sync(d);
    await r.sync(structuredClone(d));
    expect(api.schedule).toHaveBeenCalledTimes(1);
    expect(api.cancel).not.toHaveBeenCalled();

    // Importar CaixaBank mueve solo su aviso; desactivar N26 lo quita
    const next = setReminder(recordImport(d, ["CaixaBank ···3456"], new Date(2026, 11, 2, 8)), "N26", false, 30);
    await r.sync(next);
    expect(api.schedule).toHaveBeenCalledTimes(2);
    expect(api.schedule.mock.calls[1][0].notifications.map((n) => [n.title, n.schedule!.at])).toEqual([
      ["Hace 30 días que no importas CaixaBank", new Date(2027, 0, 1, 10)],
    ]);
    expect(api.cancel).toHaveBeenCalledTimes(1);
    expect(api.pending.size).toBe(1);

    // Borrar todo (o restaurar una copia sin avisos) no deja nada programado
    await r.sync(emptyData());
    expect(api.pending.size).toBe(0);
  });

  it("si quitas el permiso en los ajustes del móvil, se retiran; al devolverlo, vuelven", async () => {
    const api = fakeApi();
    const r = make(api);
    const d = withReminder(data("N26"), "N26");
    await r.sync(d);
    api.display = "denied";
    await r.sync(d);
    expect(api.pending.size).toBe(0);
    expect(r.state.value).toBe("denied");
    api.display = "granted";
    await r.sync(d);
    expect(api.pending.size).toBe(1);
  });

  it("varios cambios seguidos se cuadran en serie y gana el último", async () => {
    const api = fakeApi();
    const r = make(api);
    const base = data("CaixaBank ···3456", "N26");
    const runs = [r.sync(withReminder(base, "N26")), r.sync(withReminder(base, "CaixaBank ···3456")), r.sync(withReminder(base, "N26", 7))];
    await Promise.all(runs);
    expect(api.getPending.mock.calls.length).toBeLessThanOrEqual(2);
    expect([...api.pending.values()].map((n) => n.title)).toEqual(["Hace 7 días que no importas N26"]);
  });

  it("un fallo del sistema no rompe la app: se queda en la consola", async () => {
    const api = fakeApi();
    api.getPending.mockRejectedValueOnce(new Error("sin servicio"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const r = make(api);
    await expect(r.sync(withReminder(data("N26"), "N26"))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    await r.sync(withReminder(data("N26"), "N26"));
    expect(api.pending.size).toBe(1);
  });

  it("el permiso se pide al activar un aviso o probarlo; el de prueba sale en un minuto", async () => {
    const api = fakeApi("prompt");
    api.onAsk = "granted";
    const r = make(api);
    expect(await r.test()).toBe("granted");
    expect(api.requestPermissions).toHaveBeenCalledTimes(1);
    expect(api.scheduled).toEqual([
      expect.objectContaining({ id: TEST_REMINDER_ID, isExactNotification: false, schedule: { at: new Date(NOW.getTime() + 60_000), allowWhileIdle: true } }),
    ]);
    expect(api.scheduled[0].body).not.toMatch(/\d|€/);
    // El aviso de prueba no lo quita el siguiente cuadre
    await r.sync(emptyData());
    expect(api.pending.has(TEST_REMINDER_ID)).toBe(true);

    const denied = fakeApi("prompt");
    denied.onAsk = "denied";
    const r2 = make(denied);
    expect(await r2.test()).toBe("denied");
    expect(denied.schedule).not.toHaveBeenCalled();
    denied.onAsk = "prompt-with-rationale";
    expect(await r2.ask()).toBe("prompt");
  });
});
