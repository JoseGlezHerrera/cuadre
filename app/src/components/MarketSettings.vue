<script setup lang="ts">
/** Ajustes → Cotizaciones en línea: interruptor, clave de EODHD, uso de la cuota y qué se envía. */
import { computed, ref } from "vue";
import { todayUtcIso } from "../core/market/dates";
import { ERROR_HELP, ago } from "../core/market/labels";
import { isSmallPlan } from "../core/market/refresh";
import { market } from "../market";
import { askKey, consentSheet, enableQuotes, forgetKey, turnOff } from "../marketUi";
import { store } from "../store";
import { confirmDialog } from "../ui";
import Icon from "./Icon.vue";

const enabled = computed(() => market.enabled.value);
const hasKey = computed(() => market.keyState.value === "set");
const busy = ref(false);

async function run(fn: () => Promise<void>) {
  busy.value = true;
  try {
    await fn();
  } finally {
    busy.value = false;
  }
}

function toggle(ev: Event) {
  const el = ev.target as HTMLInputElement;
  const on = el.checked;
  // El interruptor refleja lo guardado: si hace falta pasar por la hoja de consentimiento, sigue apagado hasta aceptar
  el.checked = enabled.value;
  void run(() => (on ? enableQuotes() : turnOff()));
}

async function removeKey() {
  const ok = await confirmDialog({
    title: "Quitar la clave",
    body: "Se borra de este móvil la clave de EODHD. Sin clave no se piden precios hasta que pongas otra.",
    confirm: "Quitar clave",
  });
  if (ok) await run(forgetKey);
}

const usage = computed(() => {
  const c = market.cache.value;
  const a = c.account;
  const today = todayUtcIso(market.now.value);
  const used = Math.max(a && a.usedDate === today ? a.used : 0, c.usage.day === today ? c.usage.calls : 0);
  if (!a) return used ? `Hoy: ${used} ${used === 1 ? "petición" : "peticiones"}` : "";
  const plan = isSmallPlan(a) ? "Con este plan, al abrir la app y como mucho cada hora." : "Con este plan, cada 15 min con la app abierta.";
  return `Hoy: ${used.toLocaleString("es-ES")} de ${a.dailyLimit.toLocaleString("es-ES")} peticiones. ${plan}`;
});
const lastRefresh = computed(() => {
  const at = market.cache.value.lastRefresh;
  return at ? `Última actualización: ${ago(at, market.now.value)}` : "Aún no se ha actualizado";
});
const lastError = computed(() => {
  const e = market.cache.value.lastError;
  return e ? (ERROR_HELP[e.kind] ?? e.message) : null;
});
const used = computed(() => store.data.value.settings.market.consentAt !== null);
</script>

<template>
  <section class="section" aria-labelledby="s-market">
    <div class="section-head"><h2 id="s-market">Cotizaciones en línea</h2></div>
    <p v-if="!market.supported" class="panel muted small" data-testid="market-unsupported">
      Solo en la app de Android. En el navegador, Cuadre no se conecta a nada: los precios se ponen a mano en Cartera.
    </p>
    <template v-else>
      <ul class="group" data-testid="market-settings">
        <li>
          <label class="row toggle">
            <Icon name="globe" :size="22" />
            <span class="row-main">
              <span>Precios automáticos</span>
              <span class="muted xsmall">
                Precios de EODHD (15–20 min de retraso) y cambio del BCE. Solo salen ISIN y símbolos, nunca importes.
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              class="switch"
              :checked="enabled"
              :disabled="busy"
              aria-label="Cotizaciones en línea"
              data-testid="market-switch"
              @change="toggle"
            />
          </label>
        </li>
        <li class="row key">
          <Icon name="key" :size="22" />
          <span class="row-main">
            <span>Clave de EODHD</span>
            <span class="muted xsmall" data-testid="market-key-state">
              {{ hasKey ? "Guardada en este móvil, cifrada." : "Sin clave. Consigue una gratis en eodhd.com y pégala aquí." }}
            </span>
          </span>
          <span class="key-actions">
            <button class="btn tonal small" type="button" :disabled="busy" data-testid="market-key" @click="run(askKey)">
              {{ hasKey ? "Cambiar" : "Poner clave" }}
            </button>
            <button v-if="hasKey" class="icon-btn" type="button" :disabled="busy" aria-label="Quitar la clave de EODHD" @click="removeKey">
              <Icon name="trash" :size="20" />
            </button>
          </span>
        </li>
        <li v-if="enabled" class="row" data-testid="market-usage">
          <Icon name="refresh" :size="22" />
          <span class="row-main">
            <span>{{ lastRefresh }}</span>
            <span v-if="usage" class="muted xsmall">{{ usage }}</span>
            <span v-if="lastError" class="warn xsmall"><Icon name="alert" :size="14" /> {{ lastError }}</span>
          </span>
        </li>
        <li>
          <button class="row" type="button" data-testid="market-info" @click="consentSheet = 'info'">
            <Icon name="info" :size="22" />
            <span class="row-main">
              <span>Qué se envía y a quién</span>
              <span class="muted xsmall">{{ used ? "Lo que aceptaste al activarlas." : "Léelo antes de activarlas." }}</span>
            </span>
            <Icon name="chevron-right" :size="18" />
          </button>
        </li>
      </ul>
      <p class="muted xsmall pad">
        La clave es tuya: crea una cuenta gratuita en
        <a href="https://eodhd.com/register" target="_blank" rel="noopener noreferrer">eodhd.com</a>
        y copia tu «API token». Con el plan gratis hay 20 peticiones al día; si se acaban, la cartera sigue con los últimos
        precios.
      </p>
    </template>
  </section>
</template>

<style scoped>
.row > svg:first-child {
  flex: none;
  color: var(--primary);
}
.toggle {
  cursor: pointer;
}
.key {
  flex-wrap: wrap;
}
.key-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.warn {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  color: var(--text);
  margin-top: 4px;
}
.warn svg {
  flex: none;
  color: var(--warn);
  margin-top: 2px;
}
.pad {
  padding: 0 4px;
}
</style>
