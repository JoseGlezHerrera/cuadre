<script setup lang="ts">
/**
 * Ficha de un valor del buscador: precio, variación del día y gráfica (1D, 1S, 1M, 1A, Máx.), y desde aquí
 * seguirlo, apuntar una compra o crear un plan. Los cierres diarios salen de una sola petición al día.
 */
import { computed, ref, watch } from "vue";
import { todayUtcIso } from "../core/market/dates";
import { ERROR_HELP, atText, exchangeName, listingKind, nativeMoney } from "../core/market/labels";
import { CHART_RANGES, downsample, sliceRange, type ChartRange } from "../core/market/search";
import { MarketError, type Listing } from "../core/market/types";
import { changePct } from "../core/market/eodhd";
import { market } from "../market";
import { store } from "../store";
import { errorText, notify, pct } from "../ui";
import BuySheet from "./BuySheet.vue";
import Icon from "./Icon.vue";
import PlanSheet from "./PlanSheet.vue";
import PriceChart, { type ChartPoint } from "./PriceChart.vue";
import Sheet from "./Sheet.vue";

const props = defineProps<{ listing: Listing | null }>();
const emit = defineEmits<{ close: [] }>();

const range = ref<ChartRange>("1M");
const bars = ref<{ date: string; close: string }[]>([]);
const intra = ref<{ t: number; close: string }[]>([]);
const loading = ref(false);
const chartError = ref<string | null>(null);
const quoteError = ref<string | null>(null);
const buyOpen = ref(false);
const planOpen = ref(false);

const l = computed(() => props.listing);
const quote = computed(() => (l.value ? market.quoteOf(l.value.code) : undefined));
const watching = computed(() => !!l.value && store.data.value.settings.market.watchlist.some((w) => w.code === l.value!.code));
const tradable = computed(() => !!l.value?.isin && l.value.type !== "index");
const freePlan = computed(() => market.cache.value.account?.plan === "free");
const held = computed(() => !!l.value?.isin && store.data.value.transactions.some((t) => t.symbol === l.value!.isin));
const dayPct = computed(() => (quote.value ? changePct(quote.value.price, quote.value.previousClose) : null));
const eurApprox = computed(() => {
  const q = quote.value;
  if (!q || q.currency === "EUR") return null;
  const cur = q.currency === "GBX" ? "GBP" : q.currency;
  const r = market.rateOf(cur);
  if (!r) return null;
  const units = q.currency === "GBX" ? Number(q.price) / 100 : Number(q.price);
  return (units / Number(r.perEur)).toLocaleString("es-ES", { style: "currency", currency: "EUR" });
});
const money = (v: number) => (l.value ? nativeMoney(String(v), l.value.currency) : String(v));
const dateFmt = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const timeFmt = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });

const points = computed<ChartPoint[]>(() => {
  if (range.value === "1D") return downsample(intra.value).map((p) => ({ label: timeFmt.format(new Date(p.t * 1000)), value: Number(p.close) }));
  const today = todayUtcIso(market.now.value);
  return downsample(sliceRange(bars.value, range.value, today)).map((b) => ({ label: dateFmt.format(new Date(`${b.date}T12:00:00Z`)).replace(/\./g, ""), value: Number(b.close) }));
});

const say = (e: unknown) => (e instanceof MarketError ? (e.kind === "forbidden" ? "" : (ERROR_HELP[e.kind] ?? e.message)) : errorText(e));

async function loadChart() {
  const code = l.value?.code;
  if (!code) return;
  chartError.value = null;
  loading.value = true;
  try {
    if (range.value === "1D") intra.value = await market.intraday(code);
    else bars.value = await market.chart(code);
    if (!points.value.length) chartError.value = "No hay precios de este tramo.";
  } catch (e) {
    if (e instanceof MarketError && e.kind === "forbidden") {
      chartError.value =
        range.value === "1D" ? "La gráfica del día necesita un plan de EODHD con datos intradía." : "Tu plan de EODHD no incluye el histórico de este valor.";
    } else chartError.value = say(e);
  } finally {
    loading.value = false;
  }
}

watch(
  () => l.value?.code,
  async (code) => {
    if (!code || !l.value) return;
    range.value = "1M";
    bars.value = [];
    intra.value = [];
    quoteError.value = null;
    void loadChart();
    try {
      await market.refreshQuotes([l.value]);
    } catch (e) {
      quoteError.value = say(e);
    }
  },
  { immediate: true },
);
watch(range, () => void loadChart());

async function toggleWatch() {
  if (!l.value) return;
  try {
    if (watching.value) {
      await store.unwatch(l.value.code);
      notify("Ya no lo sigues");
    } else {
      await store.watch(l.value);
      notify("Añadido a tu lista de seguimiento");
    }
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  }
}
</script>

<template>
  <Sheet :open="!!l" :title="l?.name ?? ''" @close="emit('close')">
    <template v-if="l">
      <p class="muted small" data-testid="asset-meta">
        {{ listingKind(l.type) }} en {{ exchangeName(l.code) }} ({{ l.code }}), en {{ l.currency }}<template v-if="l.isin">. ISIN {{ l.isin }}</template>
      </p>

      <div class="price" data-testid="asset-price">
        <template v-if="quote">
          <strong class="num big">{{ nativeMoney(quote.price, quote.currency) }}</strong>
          <span v-if="dayPct !== null" class="small" data-testid="asset-change">
            <strong :class="dayPct > 0 ? 'pos' : dayPct < 0 ? 'neg' : ''">{{ dayPct > 0 ? "+" : "" }}{{ pct(dayPct, 2) }}</strong>
            {{ quote.kind === "nav" ? "desde el valor anterior" : "en el día" }}
          </span>
          <span class="muted xsmall">
            <template v-if="eurApprox">Unos {{ eurApprox }} al cambio del BCE. </template>
            {{ quote.kind === "nav" ? `Valor liquidativo ${atText(quote.at, market.now.value)}.` : `Precio ${atText(quote.at, market.now.value)}, con 15–20 min de retraso.` }}
          </span>
        </template>
        <span v-else-if="quoteError" class="muted small">{{ quoteError }}</span>
        <span v-else class="muted small">Buscando el precio…</span>
      </div>

      <div class="ranges" role="group" aria-label="Periodo de la gráfica">
        <button
          v-for="r in CHART_RANGES"
          :key="r.id"
          type="button"
          class="chip"
          :aria-pressed="range === r.id"
          :data-testid="`range-${r.id}`"
          @click="range = r.id"
        >
          {{ r.label }}
        </button>
      </div>
      <div class="chart-box" :class="{ loading }" :aria-busy="loading">
        <PriceChart v-if="points.length > 1" :points="points" :format="money" :title="`Precio de ${l.name}`" />
        <p v-else-if="chartError" class="muted small" data-testid="chart-error">{{ chartError }}</p>
        <p v-else class="muted small">{{ loading ? "Cargando la gráfica…" : "Sin datos para dibujar." }}</p>
        <p v-if="chartError && points.length > 1" class="muted small" data-testid="chart-error">{{ chartError }}</p>
        <p v-if="freePlan && (range === '1A' || range === 'MAX') && points.length > 1" class="muted xsmall" data-testid="chart-free">
          Con el plan gratis de EODHD, el histórico es del último año.
        </p>
      </div>

      <div class="actions">
        <button class="btn tonal" type="button" :aria-pressed="watching" data-testid="asset-watch" @click="toggleWatch">
          <Icon :name="watching ? 'check' : 'plus'" :size="18" />
          {{ watching ? "Siguiendo" : "Seguir" }}
        </button>
        <button v-if="tradable" class="btn" type="button" data-testid="asset-buy" @click="buyOpen = true">Apuntar una compra</button>
        <button v-if="tradable" class="btn" type="button" data-testid="asset-plan" @click="planOpen = true">Crear un plan</button>
      </div>
      <p v-if="held" class="muted xsmall">Ya lo tienes en tu cartera.</p>
      <p v-if="!tradable" class="muted xsmall">
        {{ l.type === "index" ? "Un índice no se compra: puedes seguirlo." : "Sin ISIN no se puede apuntar en tu cartera: puedes seguirlo." }}
      </p>

      <BuySheet :open="buyOpen" :listing="l" :price-eur="null" @close="buyOpen = false" />
      <PlanSheet :open="planOpen" :plan="null" :asset="l.isin ? { isin: l.isin, name: l.name } : null" @close="planOpen = false" />
    </template>
  </Sheet>
</template>

<style scoped>
.price {
  display: grid;
  gap: 4px;
}
.price .big {
  font-size: var(--fs-2xl);
}
.price span {
  display: flex;
  align-items: center;
  gap: 4px;
}
.price .pos {
  color: var(--pos);
}
.price .neg {
  color: var(--neg);
}
.ranges {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.chart-box {
  min-height: 120px;
  transition: opacity var(--dur, 0.2s);
}
.chart-box.loading {
  opacity: 0.55;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.actions .btn {
  flex: 1 1 auto;
}
</style>
