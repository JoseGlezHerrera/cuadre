<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import AllocationBar from "../components/AllocationBar.vue";
import EmptyState from "../components/EmptyState.vue";
import Icon from "../components/Icon.vue";
import Money from "../components/Money.vue";
import SellSheet from "../components/SellSheet.vue";
import type { Big } from "../core/money";
import { portfolioView } from "../core/reports";
import { harvestIdeas, simulate, type Simulation } from "../core/simulate";
import { store } from "../store";
import { dateShort, errorText, fmt, notify, pct, shares } from "../ui";

const view = computed(() => portfolioView(store.data.value.transactions, store.data.value.prices));
const fee = computed(() => store.data.value.settings.sellFee);
const priceMap = computed(() => new Map(store.data.value.prices.map((p) => [p.symbol, p.price])));
const eur = (b: Big) => Number(b.round(2).toString());
const missing = computed(() => view.value.positions.filter((p) => p.price == null).length);

function trySim(orders: { symbol: string; shares: string; price: string }[]): Simulation | null {
  if (!orders.length) return null;
  try {
    return simulate(store.data.value.transactions, orders, { fee: fee.value });
  } catch {
    return null;
  }
}
const perPosition = computed(() => {
  const out = new Map<string, Simulation>();
  for (const p of view.value.positions) {
    const price = priceMap.value.get(p.symbol);
    const s = price ? trySim([{ symbol: p.symbol, shares: "all", price }]) : null;
    if (s) out.set(p.symbol, s);
  }
  return out;
});
const sellAll = computed(() => {
  const ps = view.value.positions;
  if (!ps.length || ps.some((p) => !priceMap.value.has(p.symbol))) return null;
  return trySim(ps.map((p) => ({ symbol: p.symbol, shares: "all", price: priceMap.value.get(p.symbol)! })));
});
const ideas = computed(() => {
  try {
    return harvestIdeas(store.data.value.transactions, priceMap.value, { fee: fee.value });
  } catch {
    return [];
  }
});
const allocation = computed(() =>
  view.value.positions.map((p) => ({ key: p.symbol, name: p.name, value: p.value ?? p.cost })),
);
const pnlPct = computed(() =>
  view.value.pnl != null && view.value.totalCost > 0 ? view.value.pnl / view.value.totalCost : null,
);

const drafts = reactive<Record<string, string>>({});
/** Guardados en curso: una doble pulsación no lanza dos escrituras ni dos avisos. */
const saving = reactive(new Set<string>());
async function savePrice(symbol: string) {
  const v = (drafts[symbol] ?? "").trim();
  if (!v || saving.has(symbol)) return;
  saving.add(symbol);
  try {
    await store.setPrice(symbol, v);
    if ((drafts[symbol] ?? "").trim() === v) delete drafts[symbol];
    notify("Precio guardado");
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    saving.delete(symbol);
  }
}
const sellSymbol = ref<string | null>(null);
</script>

<template>
  <div class="cartera">
    <EmptyState v-if="!view.positions.length" icon="portfolio" title="No hay posiciones abiertas">
      Cuando importes compras de acciones, fondos o ETF (incluido el plan de inversión), aparecerán aquí con su coste
      y su resultado.
      <template v-if="view.realized" #actions>
        <p class="muted small">Ganancia ya realizada con ventas: {{ fmt(view.realized) }}</p>
      </template>
    </EmptyState>

    <template v-else>
      <section class="summary panel" aria-labelledby="pf-title">
        <h2 id="pf-title" class="muted label">{{ view.totalValue != null ? "Valor de tu cartera" : "Lo que has aportado" }}</h2>
        <Money class="value" :value="view.totalValue ?? view.totalCost" big />
        <dl class="stats">
          <div>
            <dt>Aportado</dt>
            <dd><Money :value="view.totalCost" /></dd>
          </div>
          <div>
            <dt>Ganancia sin vender</dt>
            <dd>
              <Money :value="view.pnl" signed tone />
              <span v-if="pnlPct != null" class="muted xsmall"> ({{ pct(pnlPct) }})</span>
            </dd>
          </div>
          <div>
            <dt>Rentabilidad anual</dt>
            <dd class="num">{{ pct(view.xirr) }}</dd>
          </div>
        </dl>
        <p v-if="missing" class="notice">
          <Icon name="info" :size="20" />
          <span>Falta el precio actual de {{ missing }} {{ missing === 1 ? "posición" : "posiciones" }}: el CSV no trae cotizaciones. Cópialo de la app de tu bróker.</span>
        </p>
        <p v-else-if="view.xirr == null" class="muted xsmall">
          La rentabilidad anual aparece cuando llevas al menos un año invirtiendo: anualizar periodos más cortos da cifras engañosas.
        </p>
      </section>

      <section class="section" aria-labelledby="alloc-title">
        <div class="section-head">
          <h2 id="alloc-title">Reparto</h2>
          <span class="muted xsmall">{{ missing ? "Según lo aportado" : "Según el valor actual" }}</span>
        </div>
        <div class="panel"><AllocationBar :items="allocation" /></div>
      </section>

      <section v-if="sellAll" class="section" data-testid="sell-all" aria-labelledby="sellall-title">
        <div class="section-head"><h2 id="sellall-title">Si lo vendieras todo hoy</h2></div>
        <div class="panel">
          <table class="table">
            <tbody>
              <tr><td>Entraría en tu cuenta</td><td><Money :value="eur(sellAll.proceeds)" /></td></tr>
              <tr><td>Comisiones ({{ sellAll.sales.length }} ventas)</td><td><Money :value="-eur(sellAll.fees)" /></td></tr>
              <tr>
                <td>{{ sellAll.tax.gte(0) ? "IRPF estimado" : "Te ahorrarías de IRPF" }}</td>
                <td><Money :value="-eur(sellAll.tax)" :tone="sellAll.tax.lt(0)" /></td>
              </tr>
              <tr class="total"><td>Beneficio neto</td><td><Money :value="eur(sellAll.netProfit)" signed tone /></td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-if="ideas.length" class="section" aria-labelledby="ideas-title">
        <div class="section-head"><h2 id="ideas-title">Pérdidas que compensan</h2></div>
        <ul class="group">
          <li v-for="i in ideas" :key="i.symbol" class="row">
            <span class="row-main">
              <span class="ellipsis">{{ i.name }}</span>
              <span class="muted xsmall">Venderla supondría una pérdida de {{ fmt(-eur(i.loss)) }}</span>
            </span>
            <span class="row-end">
              <Money :value="eur(i.taxSaving)" class="pos" />
              <span class="muted xsmall">menos de IRPF</span>
            </span>
          </li>
        </ul>
        <p class="muted xsmall pad">
          Compensaría ganancias que ya has realizado este año. Si vuelves a comprar ese valor en los dos meses siguientes,
          la pérdida no cuenta.
        </p>
      </section>

      <section class="section" aria-labelledby="pos-title">
        <div class="section-head"><h2 id="pos-title">Posiciones</h2></div>
        <article v-for="p in view.positions" :key="p.symbol" class="panel position" data-testid="position">
          <header class="pos-head">
            <div class="row-main">
              <h3 class="wrap">{{ p.name }}</h3>
              <span class="muted xsmall">{{ p.symbol }}, {{ shares(p.shares) }} {{ Number(p.shares) === 1 ? "acción" : "acciones" }}</span>
            </div>
            <div class="row-end">
              <Money class="pos-value" :value="p.value ?? p.cost" />
              <Money v-if="p.pnl != null" class="xsmall" :value="p.pnl" signed tone />
              <span v-else class="muted xsmall">Sin precio</span>
            </div>
          </header>
          <dl class="pos-stats">
            <div><dt>Coste total</dt><dd><Money :value="p.cost" /></dd></div>
            <div><dt>Coste medio</dt><dd><Money :value="p.avgPrice" /></dd></div>
            <div v-if="perPosition.get(p.symbol)">
              <dt>Si vendes hoy, neto</dt>
              <dd><Money :value="eur(perPosition.get(p.symbol)!.netProfit)" signed tone /></dd>
            </div>
          </dl>
          <form class="price" @submit.prevent="savePrice(p.symbol)">
            <label class="field">
              <span>Precio actual{{ p.price != null ? `: ${fmt(p.price)} (${dateShort((p.priceUpdated ?? "").slice(0, 10))})` : "" }}</span>
              <span class="price-row">
                <input
                  v-model="drafts[p.symbol]"
                  class="input num"
                  inputmode="decimal"
                  autocomplete="off"
                  :placeholder="p.price != null ? 'Nuevo precio' : 'Precio por acción'"
                  :data-testid="`price-${p.symbol}`"
                  :aria-label="`Precio actual de ${p.name}`"
                />
                <button
                  class="btn tonal"
                  type="submit"
                  :disabled="!drafts[p.symbol] || saving.has(p.symbol)"
                  :aria-busy="saving.has(p.symbol)"
                >
                  Guardar
                </button>
              </span>
            </label>
          </form>
          <button class="btn block" type="button" :data-testid="`simulate-${p.symbol}`" @click="sellSymbol = p.symbol">
            <Icon name="calculator" :size="20" />
            ¿Y si vendo?
          </button>
        </article>
      </section>

      <p v-if="view.realized" class="muted small pad">Ganancia ya realizada con ventas: {{ fmt(view.realized) }}.</p>
    </template>

    <div v-for="w in view.warnings" :key="w" class="notice">
      <Icon name="alert" :size="20" />
      <span>{{ w }}</span>
    </div>

    <SellSheet :symbol="sellSymbol" @close="sellSymbol = null" />
  </div>
</template>

<style scoped>
.cartera {
  display: grid;
  gap: 24px;
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
}
.summary {
  display: grid;
  gap: 12px;
}
.label {
  font-family: var(--font-ui);
  font-size: var(--fs-sm);
  font-weight: 500;
}
.value {
  font-size: clamp(2.2rem, 10vw, 3rem);
  color: var(--text);
}
.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 12px;
  margin: 4px 0 0;
}
.stats dt,
.pos-stats dt {
  color: var(--text-2);
  font-size: var(--fs-xs);
}
.stats dd {
  margin: 2px 0 0;
  font-weight: 600;
}
.position {
  display: grid;
  gap: 14px;
}
.pos-head {
  display: flex;
  gap: 12px;
}
.pos-head h3 {
  font-size: var(--fs-md);
}
.pos-value {
  font-weight: 700;
  font-size: var(--fs-md);
}
.pos-stats {
  display: grid;
  gap: 6px;
  margin: 0;
}
.pos-stats div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: var(--fs-sm);
}
.pos-stats dt {
  font-size: var(--fs-sm);
}
.pos-stats dd {
  margin: 0;
}
.price-row {
  display: flex;
  gap: 8px;
}
.price-row .input {
  flex: 1;
}
.pad {
  padding: 0 4px;
}
</style>
