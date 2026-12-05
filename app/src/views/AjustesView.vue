<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import Icon from "../components/Icon.vue";
import ImportButton from "../components/ImportButton.vue";
import LicensesSheet from "../components/LicensesSheet.vue";
import MarketSettings from "../components/MarketSettings.vue";
import OwnAccounts from "../components/OwnAccounts.vue";
import { accountStatuses, type AccountStatus } from "../core/accounts";
import { DEMO_SOURCE } from "../core/demo";
import { REMIND_DAY_OPTIONS, accountPref, planReminders } from "../core/reminders";
import PrivacySheet from "../components/PrivacySheet.vue";
import { SITE_URL } from "../config";
import { market } from "../market";
import { reminders, remindersSupported } from "../native/reminders";
import { readFileText, store } from "../store";
import { confirmDialog, dayMonth, errorText, notify, ui } from "../ui";

const rules = computed(() =>
  [...store.data.value.rules].sort((a, b) => a.pattern.localeCompare(b.pattern) || a.category.localeCompare(b.category)),
);
const count = computed(() => store.data.value.transactions.length);
const statuses = computed(() => accountStatuses(store.data.value.transactions));
const busy = ref(false);
const version = __APP_VERSION__;
const showPrivacy = ref(false);
const showLicenses = ref(false);

async function run(fn: () => Promise<void>) {
  busy.value = true;
  try {
    await fn();
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
}

// ---------- Recordatorios para importar (solo en la app de Android) ----------
const remindersOn = remindersSupported();
const notifyState = reminders.state;
const savingReminder = ref<string | null>(null);
const NO_PERMISSION =
  "Para avisarte, Cuadre necesita permiso de notificaciones. Actívalo en Ajustes del móvil → Aplicaciones → Cuadre → Notificaciones.";
const canRemind = (a: AccountStatus) => remindersOn && a.source !== DEMO_SOURCE;
const pref = (account: string) => accountPref(store.data.value, account);
const dayOptions = (current: number) => [...new Set([...REMIND_DAY_OPTIONS, current])].sort((a, b) => a - b);
const nextReminder = computed(() => new Map(planReminders(store.data.value, new Date()).map((p) => [p.account, p.at])));
const localIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const nextText = (account: string) => {
  if (notifyState.value === "denied") return "Las notificaciones de Cuadre están desactivadas en el móvil: este aviso no saldrá.";
  const at = nextReminder.value.get(account);
  return at ? `Próximo aviso: ${dayMonth(localIso(at))}, si no la importas antes` : "";
};
onMounted(() => {
  if (remindersOn) reminders.refresh().catch(() => undefined);
});

async function toggleReminder(account: string, ev: Event) {
  const el = ev.target as HTMLInputElement;
  const on = el.checked;
  savingReminder.value = account;
  try {
    // El permiso se pide aquí, al activar el aviso, y no al abrir la app
    if (on && (await reminders.ask()) !== "granted") {
      el.checked = false;
      notify(NO_PERMISSION, { kind: "error" });
      return;
    }
    await store.setReminder(account, on, pref(account).remindDays);
  } catch (e) {
    el.checked = !on;
    notify(errorText(e), { kind: "error" });
  } finally {
    savingReminder.value = null;
  }
}

async function changeReminderDays(account: string, ev: Event) {
  const el = ev.target as HTMLSelectElement;
  savingReminder.value = account;
  try {
    await store.setReminder(account, pref(account).remind, Number(el.value));
  } catch (e) {
    el.value = String(pref(account).remindDays);
    notify(errorText(e), { kind: "error" });
  } finally {
    savingReminder.value = null;
  }
}

const testReminder = () =>
  run(async () => {
    if ((await reminders.test()) === "granted") notify("Te llegará un aviso de prueba en un minuto.");
    else notify(NO_PERMISSION, { kind: "error" });
  });

const feeDraft = ref(store.data.value.settings.sellFee.replace(".", ","));
const saveFee = () =>
  run(async () => {
    await store.setSellFee(feeDraft.value);
    feeDraft.value = store.data.value.settings.sellFee.replace(".", ",");
    notify("Comisión guardada");
  });

const removeRule = (pattern: string, category: string) =>
  run(async () => {
    await store.removeRule(pattern, category);
    notify("Regla borrada", { action: { label: "Deshacer", run: () => store.undo().then(() => notify("Regla recuperada")) } });
  });

const profiles = computed(() =>
  [...store.data.value.settings.importProfiles].sort((a, b) => a.name.localeCompare(b.name, "es")),
);
const removeProfile = (id: string, name: string) =>
  run(async () => {
    await store.removeImportProfile(id);
    notify(`Formato «${name}» olvidado`, {
      action: { label: "Deshacer", run: () => store.undo().then(() => notify("Formato recuperado")) },
    });
  });

const exportBackup = () =>
  run(async () => {
    await store.exportBackup();
  });

async function onRestore(ev: Event) {
  const el = ev.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = "";
  if (!file) return;
  await run(async () => {
    const next = store.parseBackup(await readFileText(file));
    const ok = await confirmDialog({
      title: "Restaurar copia",
      body: `Se sustituirán tus datos actuales (${count.value} movimientos) por los de la copia (${next.transactions.length} movimientos).`,
      confirm: "Restaurar",
      danger: count.value > 0,
    });
    if (!ok) return;
    await store.restore(next);
    ui.month = store.months.value[0] ?? "";
    notify(`Copia restaurada: ${next.transactions.length} movimientos`);
  });
}

const loadDemo = () =>
  run(async () => {
    await store.loadDemo();
    ui.month = store.months.value[1] ?? store.months.value[0] ?? "";
    ui.tab = "resumen";
    notify("Cargados seis meses de datos de ejemplo");
  });

async function wipe() {
  const ok = await confirmDialog({
    title: "Borrar todos los datos",
    body: "Se eliminarán de este dispositivo todos los movimientos, reglas, precios y ajustes, y la clave de cotizaciones si la hay. No se puede deshacer.",
    confirm: "Borrar todo",
    danger: true,
  });
  if (!ok) return;
  await run(async () => {
    await store.wipe();
    // También la clave de EODHD y los precios descargados (dicen qué valores tenías)
    await market.wipe();
    ui.month = "";
    ui.tab = "resumen";
    notify("Datos borrados");
  });
}
</script>

<template>
  <div class="ajustes">
    <section class="section" aria-labelledby="s-data">
      <div class="section-head"><h2 id="s-data">Tus datos</h2></div>
      <ul class="group">
        <li class="row stack">
          <span class="row-main">
            <span>Importar movimientos</span>
            <span class="muted xsmall">
              Trade Republic, CaixaBank o imagin, Revolut, N26, la Norma 43 de cualquier banco español y el CSV o Excel
              de cualquier otro. También puedes usar «Compartir» → Cuadre desde la app del banco. Lo repetido se ignora,
              aunque llegue en otro formato.
            </span>
          </span>
          <ImportButton label="Elegir archivo" variant="tonal" class="small" />
        </li>
        <li>
          <button class="row" type="button" :disabled="busy || !count" @click="exportBackup">
            <Icon name="download" :size="22" />
            <span class="row-main">
              <span>Exportar copia de seguridad</span>
              <span class="muted xsmall">Tus datos solo están aquí. Guarda la copia en un sitio seguro: contiene información financiera.</span>
            </span>
          </button>
        </li>
        <li>
          <label class="row file-row">
            <input type="file" class="file" :disabled="busy" data-testid="backup-input" @change="onRestore" />
            <Icon name="upload" :size="22" />
            <span class="row-main">
              <span>Restaurar una copia</span>
              <span class="muted xsmall">Sustituye lo que hay ahora por el contenido de la copia.</span>
            </span>
          </label>
        </li>
        <li v-if="!count">
          <button class="row" type="button" :disabled="busy" @click="loadDemo">
            <Icon name="sparkle" :size="22" />
            <span class="row-main">
              <span>Cargar datos de ejemplo</span>
              <span class="muted xsmall">Seis meses inventados para ver cómo funciona la app.</span>
            </span>
          </button>
        </li>
        <li>
          <button class="row danger" type="button" :disabled="busy || !count" data-testid="wipe" @click="wipe">
            <Icon name="trash" :size="22" />
            <span class="row-main">
              <span>Borrar todos los datos</span>
              <span class="muted xsmall">Elimina todo lo guardado en este dispositivo.</span>
            </span>
          </button>
        </li>
      </ul>
    </section>

    <section v-if="statuses.length" class="section" aria-labelledby="s-status">
      <div class="section-head"><h2 id="s-status">Tus cuentas</h2></div>
      <ul class="group" data-testid="account-status">
        <li v-for="a in statuses" :key="a.account" class="row status">
          <Icon name="wallet" :size="22" />
          <span class="row-main">
            <span class="wrap">{{ a.account }}</span>
            <span class="muted xsmall">
              Al día hasta el {{ dayMonth(a.lastDate) }} · {{ a.count.toLocaleString("es-ES") }}
              {{ a.count === 1 ? "movimiento" : "movimientos" }}
            </span>
            <span v-for="g in a.gaps.slice(-3)" :key="g.after + g.before" class="gap xsmall">
              <Icon name="alert" :size="14" />
              Faltan movimientos entre el {{ dayMonth(g.after) }} y el {{ dayMonth(g.before) }}
            </span>
            <span v-if="a.gaps.length > 3" class="gap xsmall">y {{ a.gaps.length - 3 }} huecos más</span>
            <span v-if="canRemind(a)" class="remind" data-testid="reminder">
              <label class="remind-toggle">
                <span class="small">Recordarme importarla</span>
                <input
                  type="checkbox"
                  role="switch"
                  class="switch"
                  :checked="pref(a.account).remind"
                  :disabled="savingReminder === a.account"
                  :aria-label="`Recordarme importar ${a.account}`"
                  @change="toggleReminder(a.account, $event)"
                />
              </label>
              <template v-if="pref(a.account).remind">
                <span class="remind-when small">
                  Si pasan
                  <select
                    class="select remind-days"
                    :value="pref(a.account).remindDays"
                    :disabled="savingReminder === a.account"
                    :aria-label="`Días sin importar ${a.account} antes del aviso`"
                    @change="changeReminderDays(a.account, $event)"
                  >
                    <option v-for="d in dayOptions(pref(a.account).remindDays)" :key="d" :value="d">{{ d }} días</option>
                  </select>
                  sin importar
                </span>
                <span class="muted xsmall" :class="{ gap: notifyState === 'denied' }" data-testid="reminder-next">
                  <Icon v-if="notifyState === 'denied'" name="alert" :size="14" />
                  {{ nextText(a.account) }}
                </span>
              </template>
            </span>
          </span>
        </li>
      </ul>
      <p class="muted xsmall pad">
        Los huecos se detectan con el saldo que trae cada movimiento (CaixaBank, Revolut, Norma 43 y los formatos con
        columna de saldo). Si el banco no da el saldo, solo se muestra la fecha.
        <template v-if="remindersOn">
          Los avisos salen hacia las 10:00 y solo dicen el nombre del banco: nunca importes ni saldos.
        </template>
      </p>
      <button v-if="remindersOn" class="btn ghost small" type="button" :disabled="busy" @click="testReminder">
        Probar un aviso
      </button>
    </section>

    <section class="section" aria-labelledby="s-accounts">
      <div class="section-head"><h2 id="s-accounts">Traspasos entre tus cuentas</h2></div>
      <p class="muted small pad">Lo que pasas entre tus propias cuentas no cuenta como gasto ni como ingreso.</p>
      <OwnAccounts />
    </section>

    <section class="section" aria-labelledby="s-formats">
      <div class="section-head"><h2 id="s-formats">Formatos guardados</h2></div>
      <p v-if="!profiles.length" class="panel muted small">
        Cuando importes un archivo de un banco que la app no conoce y le digas qué es cada columna, el formato se guardará
        aquí para que la próxima vez se importe solo.
      </p>
      <ul v-else class="group" data-testid="profiles">
        <li v-for="f in profiles" :key="f.id" class="row">
          <Icon name="doc" :size="22" />
          <span class="row-main">
            <span class="wrap">{{ f.name }}</span>
            <span class="muted xsmall">Guardado el {{ new Date(f.createdAt).toLocaleDateString("es-ES", { dateStyle: "medium" }) }}</span>
          </span>
          <button class="icon-btn" type="button" :disabled="busy" :aria-label="`Olvidar el formato ${f.name}`" @click="removeProfile(f.id, f.name)">
            <Icon name="trash" :size="20" />
          </button>
        </li>
      </ul>
    </section>

    <section class="section" aria-labelledby="s-rules">
      <div class="section-head"><h2 id="s-rules">Reglas de categoría</h2></div>
      <p v-if="!rules.length" class="panel muted small">
        Aún no hay reglas. Se crean al cambiar la categoría de un movimiento marcando «Aplicar también a los demás».
      </p>
      <ul v-else class="group">
        <li v-for="r in rules" :key="r.pattern + r.category" class="row">
          <span class="row-main">
            <span class="wrap">{{ r.pattern }}</span>
            <span class="muted xsmall">Va a {{ r.category }}</span>
          </span>
          <button class="icon-btn" type="button" :disabled="busy" :aria-label="`Borrar la regla de ${r.pattern}`" @click="removeRule(r.pattern, r.category)">
            <Icon name="trash" :size="20" />
          </button>
        </li>
      </ul>
    </section>

    <section class="section" aria-labelledby="s-fee">
      <div class="section-head"><h2 id="s-fee">Comisión por venta</h2></div>
      <form class="panel fee" @submit.prevent="saveFee">
        <label class="field">
          <span>Lo que cobra tu bróker por cada venta. En Trade Republic es 1 € (2 € si eliges mercado con Direct Price).</span>
          <span class="fee-row">
            <input v-model="feeDraft" class="input num" inputmode="decimal" aria-label="Comisión por venta en euros" data-testid="fee-input" />
            <span aria-hidden="true">€</span>
            <button class="btn tonal" type="submit" :disabled="busy">Guardar</button>
          </span>
        </label>
      </form>
    </section>

    <MarketSettings />

    <section class="section" aria-labelledby="s-legal">
      <div class="section-head"><h2 id="s-legal">Privacidad y legal</h2></div>
      <ul class="group">
        <li>
          <button class="row" type="button" data-testid="open-privacy" @click="showPrivacy = true">
            <Icon name="lock" :size="22" />
            <span class="row-main">
              <span>Política de privacidad</span>
              <span class="muted xsmall">No se recoge ningún dato. Solo salen del móvil, si las activas, las peticiones de cotizaciones.</span>
            </span>
            <Icon name="chevron-right" :size="18" />
          </button>
        </li>
        <li>
          <button class="row" type="button" @click="showLicenses = true">
            <Icon name="doc" :size="22" />
            <span class="row-main"><span>Licencias de código abierto</span></span>
            <Icon name="chevron-right" :size="18" />
          </button>
        </li>
        <li class="row">
          <Icon name="info" :size="22" />
          <span class="row-main">
            <span>Cuadre {{ version }}</span>
            <span class="muted xsmall">
              App independiente, sin relación con Trade Republic, CaixaBank ni ningún otro banco. Los cálculos son orientativos y no son
              asesoramiento financiero ni fiscal. <a :href="SITE_URL" target="_blank" rel="noopener noreferrer">Web del proyecto</a>.
            </span>
          </span>
        </li>
      </ul>
    </section>

    <PrivacySheet :open="showPrivacy" @close="showPrivacy = false" />
    <LicensesSheet :open="showLicenses" @close="showLicenses = false" />
  </div>
</template>

<style scoped>
.ajustes {
  display: grid;
  gap: 28px;
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
}
.row svg:first-child {
  flex: none;
  color: var(--primary);
}
.row.danger,
.row.danger svg:first-child {
  color: var(--neg);
}
.row:disabled {
  opacity: 0.5;
  cursor: default;
}
.stack {
  flex-wrap: wrap;
}
.file-row {
  position: relative;
  cursor: pointer;
}
.file-row:focus-within {
  outline: 3px solid var(--accent);
  outline-offset: -3px;
}
.file {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  cursor: pointer;
}
.fee-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fee-row .input {
  max-width: 120px;
}
.pad {
  padding: 0 4px;
}
.gap {
  display: flex;
  align-items: center;
  gap: 4px;
}
.gap svg {
  flex: none;
  color: var(--warn);
}
.status {
  align-items: flex-start;
}
.status > svg:first-child {
  margin-top: 2px;
}
.remind {
  display: grid;
  gap: 4px;
  margin-top: 6px;
}
.remind-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 48px;
  cursor: pointer;
}
.remind-when {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.remind-days {
  width: auto;
  min-height: 40px;
  padding: 6px 8px;
}
</style>
