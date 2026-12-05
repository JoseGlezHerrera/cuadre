<script setup lang="ts">
import { App as CapApp } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { computed, onBeforeUnmount, onMounted, watch } from "vue";
import Icon from "./components/Icon.vue";
import ImportButton from "./components/ImportButton.vue";
import ImportReportSheet from "./components/ImportReportSheet.vue";
import MappingSheet from "./components/MappingSheet.vue";
import MarketConsentSheet from "./components/MarketConsentSheet.vue";
import NavBar from "./components/NavBar.vue";
import Sheet from "./components/Sheet.vue";
import Snackbar from "./components/Snackbar.vue";
import { importFrom } from "./importFlow";
import { market } from "./market";
import { plans } from "./plans";
import { reminders, remindersSupported } from "./native/reminders";
import { listenForSharedFiles } from "./native/shareIntent";
import { store } from "./store";
import { closeTop, confirmDialog, confirmState, errorText, initRouting, notify, openLayers, ui, type Tab } from "./ui";
import AjustesView from "./views/AjustesView.vue";
import CarteraView from "./views/CarteraView.vue";
import DataErrorView from "./views/DataErrorView.vue";
import MovimientosView from "./views/MovimientosView.vue";
import RentaView from "./views/RentaView.vue";
import ResumenView from "./views/ResumenView.vue";
import WelcomeView from "./views/WelcomeView.vue";

const VIEWS = {
  resumen: ResumenView,
  movimientos: MovimientosView,
  cartera: CarteraView,
  renta: RentaView,
  ajustes: AjustesView,
} as const;
const TITLES: Record<Tab, string> = {
  resumen: "Resumen",
  movimientos: "Movimientos",
  cartera: "Cartera",
  renta: "Renta",
  ajustes: "Ajustes",
};

const state = computed<"loading" | "corrupt" | "welcome" | "view">(() => {
  if (!store.ready.value) return "loading";
  if (store.loadStatus.value === "corrupt" && ui.tab !== "ajustes") return "corrupt";
  if (!store.hasData.value && ui.tab !== "ajustes") return "welcome";
  return "view";
});

// Mantener un mes válido seleccionado
watch(
  () => store.months.value,
  (months) => {
    if (!months.includes(ui.month)) ui.month = months[0] ?? "";
  },
  { immediate: true },
);

function selectTab(t: Tab) {
  ui.tab = t;
  window.scrollTo({ top: 0 });
}

async function removeDemo() {
  const ok = await confirmDialog({
    title: "Quitar los datos de ejemplo",
    body: "La app quedará vacía para que importes tus propios movimientos.",
    confirm: "Quitar ejemplo",
  });
  if (!ok) return;
  try {
    await store.removeDemo();
    notify("Datos de ejemplo quitados");
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  }
}

// ---------- Botón atrás de Android (retroceso predictivo, Android 16 / targetSdk 36) ----------
// Solo interceptamos «atrás» cuando hay algo que cerrar o no estamos en Resumen. En la raíz se
// desactiva el manejador para que el sistema haga su animación de volver al inicio.
let backHandle: PluginListenerHandle | null = null;
let stopShare: (() => void) | null = null;
let resumeHandle: PluginListenerHandle | null = null;
let stopReminders: (() => void) | null = null;
let marketHandles: (PluginListenerHandle | null)[] = [];
let stopMarketWatch: (() => void) | null = null;
let stopPlansWatch: (() => void) | null = null;
// Lo que decide qué precios pedir: encendido, valores elegidos a mano y posiciones abiertas
const marketInputs = computed(() => {
  const m = store.data.value.settings.market;
  return JSON.stringify([m.enabled, m.overrides.map((o) => [o.isin, o.code, o.currency]), [...market.livePrices.value.keys()].sort()]);
});
const needsBack = computed(() => openLayers.value > 0 || ui.tab !== "resumen");
watch(needsBack, (enabled) => {
  if (Capacitor.isNativePlatform()) CapApp.toggleBackButtonHandler({ enabled }).catch(() => undefined);
});

onMounted(async () => {
  initRouting();
  await store.init();
  if (Capacitor.isNativePlatform()) {
    backHandle = await CapApp.addListener("backButton", () => {
      if (closeTop()) return;
      if (ui.tab !== "resumen") selectTab("resumen");
    });
    await CapApp.toggleBackButtonHandler({ enabled: needsBack.value }).catch(() => undefined);
    // «Compartir → Cuadre»: después de cargar los datos, para reconocer también los formatos guardados.
    // Si la app se abrió desde «Compartir», el archivo estaba esperando y llega ahora.
    stopShare = await listenForSharedFiles(
      (read) => void importFrom(read),
      (message) => notify(message, { kind: "error" }),
    ).catch(() => null);
  }
  if (remindersSupported()) {
    // Recordatorios: se cuadran con los datos al abrir, al volver a la app (el permiso pudo cambiar en los
    // ajustes del móvil) y tras cada cambio (importar, activar un aviso, restaurar una copia, borrar todo)
    const syncReminders = () => {
      if (store.loadStatus.value !== "corrupt") void reminders.sync(store.data.value);
    };
    syncReminders();
    stopReminders = watch(() => store.data.value, syncReminders);
    resumeHandle = await CapApp.addListener("resume", syncReminders).catch(() => null);
  }
  // Cotizaciones en línea (apagadas por defecto): al abrir, al volver a la app y cada 15 min con ella delante;
  // nunca en segundo plano. Con ellas apagadas, cero peticiones.
  await market.init();
  market.start();
  stopMarketWatch = watch(marketInputs, () => void market.wake());
  // Planes de inversión: apuntar lo que tocaba (también los días sin abrir la app) al abrir, al volver y
  // tras cada cambio en tus planes, tus movimientos o las cotizaciones
  void plans.process();
  stopPlansWatch = watch(
    () => [store.data.value.plans, store.data.value.transactions.length, market.enabled.value, market.keyState.value],
    () => void plans.process(),
  );
  if (Capacitor.isNativePlatform()) {
    marketHandles = [
      await CapApp.addListener("pause", () => market.pause()).catch(() => null),
      await CapApp.addListener("resume", () => void market.resume().then(() => plans.process())).catch(() => null),
    ];
  }
  // Marca para la prueba de humo en emulador (CI); en release Capacitor no reenvía la consola
  console.info("cuadre:ready");
});
onBeforeUnmount(() => {
  backHandle?.remove();
  stopShare?.();
  resumeHandle?.remove();
  stopReminders?.();
  stopMarketWatch?.();
  stopPlansWatch?.();
  for (const h of marketHandles) void h?.remove();
  market.stop();
});
</script>

<template>
  <a class="skip" href="#main">Saltar al contenido</a>
  <NavBar @select="selectTab" />

  <div class="frame">
    <header class="appbar">
      <h1>{{ state === "welcome" ? "Cuadre" : TITLES[ui.tab] }}</h1>
      <ImportButton v-if="state === 'view' && ui.tab !== 'ajustes'" label="Importar" variant="tonal" class="small" />
    </header>

    <main id="main" tabindex="-1" :aria-busy="state === 'loading'">
      <div v-if="store.saveError.value" class="notice error" role="alert">
        <Icon name="alert" :size="20" />
        <span>{{ store.saveError.value }} Tus últimos cambios no se han guardado.</span>
      </div>
      <div v-if="store.loadStatus.value === 'recovered'" class="notice" role="status">
        <Icon name="info" :size="20" />
        <span>
          Una de las copias internas estaba dañada y se ha cargado la anterior. Puede faltar el último cambio que
          hiciste.
        </span>
        <button class="btn ghost small" type="button" @click="store.acknowledgeRecovery()">Entendido</button>
      </div>
      <div v-if="state === 'view' && store.isDemo.value" class="notice demo" data-testid="demo-banner">
        <Icon name="sparkle" :size="20" />
        <span>Estás viendo datos de ejemplo inventados.</span>
        <button class="btn ghost small" type="button" @click="removeDemo">Quitar ejemplo</button>
      </div>

      <div v-if="state === 'loading'" class="loading" aria-label="Cargando tus datos">
        <div class="skeleton" style="height: 196px" />
        <div class="skeleton" style="height: 120px" />
        <div class="skeleton" style="height: 220px" />
      </div>
      <DataErrorView v-else-if="state === 'corrupt'" />
      <WelcomeView v-else-if="state === 'welcome'" />
      <Transition v-else name="fade" mode="out-in">
        <component :is="VIEWS[ui.tab]" :key="ui.tab" />
      </Transition>
    </main>
  </div>

  <Snackbar />
  <MappingSheet />
  <ImportReportSheet />
  <MarketConsentSheet />
  <Sheet :open="!!confirmState" :title="confirmState?.title ?? ''" @close="confirmState?.resolve(false)">
    <template v-if="confirmState">
      <p>{{ confirmState.body }}</p>
      <div class="confirm-actions">
        <button class="btn" type="button" @click="confirmState.resolve(false)">Cancelar</button>
        <button
          class="btn"
          :class="confirmState.danger ? 'danger' : 'primary'"
          type="button"
          data-testid="confirm-ok"
          @click="confirmState.resolve(true)"
        >
          {{ confirmState.confirm }}
        </button>
      </div>
    </template>
  </Sheet>
</template>

<style scoped>
.skip {
  position: fixed;
  top: -100px;
  left: 12px;
  z-index: 100;
  padding: 12px 16px;
  border-radius: var(--r-sm);
  background: var(--accent);
  color: var(--on-accent);
  font-weight: 700;
}
.skip:focus {
  top: calc(12px + var(--safe-top));
}
.frame {
  min-height: 100dvh;
  padding-left: var(--safe-left);
  padding-right: var(--safe-right);
}
.appbar {
  container: appbar / inline-size;
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 64px;
  padding: calc(8px + var(--safe-top)) 16px 8px 20px;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  backdrop-filter: blur(10px);
}
.appbar h1 {
  min-width: 0;
  /* «Movimientos» mide 6,25 em de su fuente: si hace falta, el título se encoge lo justo para caber junto al botón */
  font-size: min(var(--fs-2xl), calc((100cqi - 64px) / 6.3));
}
.appbar :deep(.btn) {
  flex: none;
}
/* Sin sitio para «Importar» con texto: el botón se queda en icono (el texto sigue como nombre accesible) */
/* Umbral: título más largo (10,94 rem) + hueco (0,75) + botón con texto (7,19) = 18,9 em de contenido */
@container appbar (max-width: 18.9em) {
  .appbar :deep(.btn) {
    width: 48px;
    padding: 0;
    justify-content: center;
  }
  .appbar :deep(.btn-label) {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
}
main {
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
  padding: 4px 16px calc(var(--nav-h) + 32px + var(--safe-bottom));
  display: grid;
  gap: 20px;
  align-content: start;
  outline: none;
}
main > * {
  min-width: 0;
}
/* Red de seguridad: si algo imprevisto desborda, se recorta aquí en vez de ensanchar el viewport del móvil
   (que descoloca la barra de navegación y las hojas). clip no crea contenedor de scroll: sticky sigue funcionando. */
main {
  overflow-x: clip;
}
.loading {
  display: grid;
  gap: 16px;
}
.notice.demo {
  align-items: center;
  background: var(--primary-soft);
}
.notice.demo svg {
  color: var(--primary);
}
.notice .btn {
  margin-left: auto;
  flex: none;
}
.confirm-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 140ms var(--ease);
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
@media (min-width: 600px) {
  .frame {
    padding-left: calc(var(--rail-w) + var(--safe-left));
  }
  .appbar {
    padding-left: 32px;
    padding-right: 32px;
  }
  main {
    padding: 8px 32px calc(48px + var(--safe-bottom));
  }
}
</style>
