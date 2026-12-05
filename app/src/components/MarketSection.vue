<script setup lang="ts">
/**
 * Cartera → Mercado: el buscador (acciones, ETF e índices) y tu lista de seguimiento con su precio y su
 * variación del día. Solo en Android y con las cotizaciones en línea encendidas.
 */
import { computed, onMounted, ref, watch } from "vue";
import { ERROR_HELP, exchangeName, nativeMoney } from "../core/market/labels";
import { changePct } from "../core/market/eodhd";
import { MarketError, type Listing, type WatchItem } from "../core/market/types";
import { market } from "../market";
import { enableQuotes } from "../marketUi";
import { store } from "../store";
import { errorText, notify, pct } from "../ui";
import AssetSheet from "./AssetSheet.vue";
import Icon from "./Icon.vue";
import MarketSearchSheet from "./MarketSearchSheet.vue";

const on = computed(() => market.enabled.value);
const watchlist = computed(() => store.data.value.settings.market.watchlist);
const searchOpen = ref(false);
const asset = ref<Listing | null>(null);
const busy = ref(false);

/** Cada valor seguido con su precio (en su moneda) y la variación del día, si ya hay precio. */
const rows = computed(() =>
  watchlist.value.map((w) => {
    const q = market.quoteOf(w.code);
    const change = q ? changePct(q.price, q.previousClose) : null;
    return { w, price: q ? nativeMoney(q.price, q.currency) : null, change };
  }),
);
const asListing = (w: WatchItem): Listing => ({ code: w.code, name: w.name, isin: w.isin, currency: w.currency, type: w.type, exchange: w.code.slice(w.code.lastIndexOf(".") + 1), country: "" });
function pick(l: Listing) {
  searchOpen.value = false;
  asset.value = l;
}

async function refresh(force = false) {
  if (!on.value || !watchlist.value.length) return;
  busy.value = true;
  try {
    const n = await market.refreshWatch({ force });
    if (force) notify(n ? "Precios actualizados" : "Ya tenías los últimos precios");
  } catch (e) {
    if (force) notify(e instanceof MarketError ? (ERROR_HELP[e.kind] ?? e.message) : errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
}
onMounted(() => void refresh());
watch(on, (v) => v && void refresh());
</script>

<template>
  <section v-if="market.supported" class="section" aria-labelledby="market-title" data-testid="market-section">
    <div class="section-head">
      <h2 id="market-title">Mercado</h2>
      <button v-if="on && watchlist.length" class="btn ghost small" type="button" :disabled="busy" data-testid="watch-refresh" @click="refresh(true)">
        <Icon name="refresh" :size="18" /> Actualizar
      </button>
    </div>

    <p v-if="!on" class="notice info">
      <Icon name="search" :size="20" />
      <span>Busca acciones, ETF e índices, sigue su precio y crea un plan. Necesita las cotizaciones en línea.</span>
      <button class="btn ghost small" type="button" @click="enableQuotes">Ver cómo</button>
    </p>
    <template v-else>
      <button class="search-field" type="button" data-testid="market-open" @click="searchOpen = true">
        <Icon name="search" :size="20" />
        <span>Buscar acciones, ETF o índices</span>
      </button>

      <ul v-if="watchlist.length" class="group" aria-label="Lista de seguimiento" data-testid="watchlist">
        <li v-for="r in rows" :key="r.w.code">
          <button class="row" type="button" data-testid="watch-row" @click="asset = asListing(r.w)">
            <span class="row-main">
              <span class="wrap">{{ r.w.name }}</span>
              <span class="muted xsmall">{{ r.w.code }} en {{ exchangeName(r.w.code) }}</span>
            </span>
            <span v-if="r.price" class="row-end">
              <span class="num">{{ r.price }}</span>
              <span v-if="r.change !== null" class="xsmall num" :class="r.change > 0 ? 'pos' : r.change < 0 ? 'neg' : ''">
                {{ r.change > 0 ? "+" : "" }}{{ pct(r.change, 2) }}
              </span>
            </span>
            <span v-else class="muted xsmall">Sin precio aún</span>
          </button>
        </li>
      </ul>
      <p v-else class="muted small pad">Lo que sigas aparecerá aquí con su precio y su variación del día.</p>
    </template>

    <MarketSearchSheet :open="searchOpen" @close="searchOpen = false" @pick="pick" />
    <AssetSheet :listing="asset" @close="asset = null" />
  </section>
</template>

<style scoped>
.search-field {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 52px;
  padding: 0 16px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--surface);
  color: var(--text-2);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.search-field:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
.row-end {
  display: grid;
  justify-items: end;
}
.pos {
  color: var(--pos);
}
.neg {
  color: var(--neg);
}
.pad {
  padding: 0 4px;
}
</style>
