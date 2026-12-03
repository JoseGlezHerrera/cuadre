/**
 * Recordatorios para importar, en Android: notificaciones locales programadas en el propio móvil (sin
 * servidor ni push). Qué avisos tocan lo decide `core/reminders.ts`; aquí solo se cuadra lo programado
 * con lo que debería estarlo, cada vez que cambian los datos y al abrir o volver a la app.
 *
 * - El permiso de notificaciones (Android 13+) se pide solo cuando activas un aviso o pruebas uno; al
 *   abrir la app únicamente se consulta.
 * - Sin alarmas exactas: no hace falta el minuto exacto y así no se pide ese permiso especial.
 * - Reinicios: el plugin vuelve a programar lo pendiente al encender el móvil (y si un aviso tocaba con el
 *   móvil apagado, sale al encenderlo). Además, al abrir la app se reprograma todo desde los datos.
 */
import { Capacitor } from "@capacitor/core";
import { LocalNotifications, type LocalNotificationSchema, type LocalNotificationsPlugin } from "@capacitor/local-notifications";
import { ref } from "vue";
import { isReminderId, planReminders, TEST_REMINDER_ID, type PlannedReminder } from "../core/reminders";
import type { AppData } from "../core/types";

export type NotifyState = "granted" | "denied" | "prompt" | "unsupported";

const CHANNEL_ID = "recordatorios";
const MARK = "cuadre-recordatorio";
const TEST_DELAY_MS = 60_000;

export type NotificationsApi = Pick<
  LocalNotificationsPlugin,
  "checkPermissions" | "requestPermissions" | "getPending" | "cancel" | "schedule" | "createChannel"
>;

const toState = (display: string): NotifyState => (display === "granted" ? "granted" : display === "denied" ? "denied" : "prompt");

/** Firma de lo programado: si no cambia, no se vuelve a programar (ni se quita el aviso que ya se ve). */
const signature = (p: Pick<PlannedReminder, "at" | "title" | "body">) => `${p.at.toISOString()}|${p.title}|${p.body}`;

export function createReminders(api: NotificationsApi, supported: () => boolean, clock: () => Date = () => new Date()) {
  /** Para la pantalla: si los avisos activados podrán salir o no. */
  const state = ref<NotifyState>(supported() ? "prompt" : "unsupported");
  let channelReady = false;

  async function refresh(): Promise<NotifyState> {
    if (!supported()) return (state.value = "unsupported");
    return (state.value = toState((await api.checkPermissions()).display));
  }

  /** Pide el permiso (si ya lo tienes o lo negaste para siempre, Android contesta sin preguntar). */
  async function ask(): Promise<NotifyState> {
    if (!supported()) return (state.value = "unsupported");
    return (state.value = toState((await api.requestPermissions()).display));
  }

  async function ensureChannel() {
    if (channelReady) return;
    try {
      await api.createChannel({
        id: CHANNEL_ID,
        name: "Recordatorios para importar",
        description: "Te avisa cuando hace tiempo que no importas una cuenta. Nunca muestra importes ni saldos.",
        importance: 3,
        visibility: 0, // privada: en una pantalla de bloqueo que oculte contenido, no se lee el texto
        vibration: false,
      });
    } catch {
      // Android 7 no tiene canales: el aviso sale igual
    }
    channelReady = true;
  }

  const toNotification = (p: { id: number; title: string; body: string; at: Date; sig: string }): LocalNotificationSchema => ({
    id: p.id,
    title: p.title,
    body: p.body,
    channelId: CHANNEL_ID,
    schedule: { at: p.at, allowWhileIdle: true },
    isExactNotification: false,
    autoCancel: true,
    extra: { cuadre: MARK, sig: p.sig },
  });

  async function reconcile(data: AppData) {
    const granted = (await refresh()) === "granted";
    // Sin permiso no se programa nada (programar lo pediría por su cuenta) y se quita lo que hubiera
    const planned = granted ? planReminders(data, clock()) : [];
    const pending = (await api.getPending()).notifications.filter((n) => isReminderId(n.id));
    const current = new Map(pending.map((n) => [n.id, typeof n.extra?.sig === "string" ? (n.extra.sig as string) : ""]));
    const wanted = new Set(planned.map((p) => p.id));
    const obsolete = pending.filter((n) => !wanted.has(n.id));
    if (obsolete.length) await api.cancel({ notifications: obsolete.map((n) => ({ id: n.id })) });
    const changed = planned.map((p) => ({ ...p, sig: signature(p) })).filter((p) => current.get(p.id) !== p.sig);
    if (changed.length) {
      await ensureChannel();
      await api.schedule({ notifications: changed.map(toNotification) });
    }
  }

  // En serie y sin repetir trabajo: si llegan cambios mientras se programa, se vuelve a cuadrar una vez más
  let running: Promise<void> | null = null;
  let latest: AppData | null = null;
  let again = false;

  /** Deja programado exactamente lo que dicen los datos. Nunca lanza: un fallo aquí no debe romper la app. */
  function sync(data: AppData): Promise<void> {
    if (!supported()) return Promise.resolve();
    latest = data;
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        try {
          await reconcile(latest!);
        } catch (e) {
          console.warn("No se pudieron programar los recordatorios", e);
        }
      } while (again);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /** Aviso de prueba dentro de un minuto: para ver cómo sale (y comprobar que sobrevive a un reinicio). */
  async function test(): Promise<NotifyState> {
    const s = await ask();
    if (s !== "granted") return s;
    await ensureChannel();
    await api.schedule({
      notifications: [
        toNotification({
          id: TEST_REMINDER_ID,
          title: "Así te avisará Cuadre",
          body: "Este es un aviso de prueba. Los recordatorios solo dicen el nombre del banco: nunca importes ni saldos.",
          at: new Date(clock().getTime() + TEST_DELAY_MS),
          sig: "prueba",
        }),
      ],
    });
    return s;
  }

  return { state, refresh, ask, sync, test };
}

export const remindersSupported = () => Capacitor.getPlatform() === "android";

export const reminders = createReminders(LocalNotifications, remindersSupported);
