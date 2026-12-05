/** Acciones de interfaz de las cotizaciones en línea, compartidas por Cartera y Ajustes. */
import { ref } from "vue";
import { market } from "./market";
import { store } from "./store";
import { errorText, notify } from "./ui";

/** Hoja «Qué se envía y a quién»: «enable» para activar (primera vez) e «info» solo para leerla. */
export const consentSheet = ref<null | "enable" | "info">(null);

/** Encender: la primera vez pasa por la hoja que explica qué se envía y a quién; después, directo. */
export async function enableQuotes() {
  if (!store.data.value.settings.market.consentAt) {
    consentSheet.value = "enable";
    return;
  }
  await turnOn();
}

/** Tras aceptar: se enciende y, si falta la clave, se pide en el cuadro nativo de Android. */
export async function turnOn() {
  try {
    await store.setMarketEnabled(true);
  } catch (e) {
    notify(errorText(e), { kind: "error" });
    return;
  }
  if (market.keyState.value !== "set") await askKey();
  else void market.wake();
}

export async function turnOff() {
  try {
    await store.setMarketEnabled(false);
    notify("Cotizaciones apagadas: Cuadre ya no se conecta a nada");
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  }
}

/** Cuadro nativo para la clave (nunca pasa por esta parte de la app). */
export async function askKey() {
  const r = await market.promptKey();
  if (!r.ok) {
    if (r.message) notify(r.message, { kind: "error" });
    return;
  }
  notify(r.message || "Clave guardada");
  void market.wake();
}

export async function forgetKey() {
  try {
    await market.clearKey();
    notify("Clave quitada de este móvil");
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  }
}
