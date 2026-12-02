<script setup lang="ts">
import { computed, ref } from "vue";
import CategoryBars from "../components/CategoryBars.vue";
import Icon from "../components/Icon.vue";
import Money from "../components/Money.vue";
import MonthSwitcher from "../components/MonthSwitcher.vue";
import NetChart from "../components/NetChart.vue";
import OwnAccounts from "../components/OwnAccounts.vue";
import { transferCounterparties } from "../core/data";
import { detectSubscriptions, monthInsights, monthlySeries, monthSummary, type Insight } from "../core/reports";
import { store } from "../store";
import { errorText, fmt, notify, openCategory, pct, ui } from "../ui";

const txs = computed(() => store.data.value.transactions);
const summary = computed(() => monthSummary(txs.value, ui.month));
const series = computed(() => (ui.month ? monthlySeries(txs.value, ui.month, 6) : []));
const insights = computed(() => (ui.month ? monthInsights(txs.value, ui.month) : []));
const subs = computed(() => detectSubscriptions(txs.value));
const subsTotal = computed(() => subs.value.reduce((a, s) => a + s.monthly, 0));
const askAccounts = computed(
  () => !store.data.value.settings.reviewedAccounts && transferCounterparties(store.data.value).length > 0,
);

const now = new Date();
const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
const inProgress = computed(() => ui.month >= currentMonth);
const verdict = computed(() => {
  const s = summary.value;
  if (!s.income && !s.spend) return "Sin ingresos ni gastos este mes";
  if (inProgress.value) return "En lo que va de mes";
  return s.saved >= 0 ? "Te ha sobrado" : "Te ha faltado";
});
const scaleMax = computed(() => Math.max(summary.value.income, summary.value.spend, 1));

function insightText(i: Insight): string {
  switch (i.kind) {
    case "category-up":
      return ui.month >= currentMonth
        ? `${i.category}: llevas ${fmt(i.amount)}, ya por encima de tu media de ${fmt(i.average)}.`
        : `${i.category}: ${fmt(i.amount)}, un ${pct(i.change, 0)} más que tu media de ${fmt(i.average)}.`;
    case "category-down":
      return `${i.category}: ${fmt(i.amount)}, un ${pct(-i.change, 0)} menos que tu media de ${fmt(i.average)}.`;
    case "savings-rate":
      return i.rate >= 0
        ? `Has guardado el ${pct(i.rate, 0)} de lo que te ha entrado.`
        : `Has gastado un ${pct(-i.rate, 0)} más de lo que te ha entrado.`;
    case "biggest":
      return `Tu mayor gasto: ${i.merchant}, ${fmt(i.amount)}.`;
  }
}
const insightIcon = (i: Insight) =>
  i.kind === "category-up" ? "trend" : i.kind === "category-down" ? "check" : i.kind === "savings-rate" ? "wallet" : "info";

const busy = ref(false);
async function doneAccounts() {
  busy.value = true;
  try {
    await store.markAccountsReviewed();
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="resumen">
    <div class="col col-a">
    <section v-if="askAccounts" class="panel accounts o1" data-testid="ask-accounts" aria-labelledby="acc-title">
      <h2 id="acc-title">¿Alguna de estas cuentas es tuya?</h2>
      <p class="muted small">
        Marca tus otras cuentas, por ejemplo la de otro banco. Lo que pasas entre ellas no cuenta como gasto ni como
        ingreso.
      </p>
      <OwnAccounts in-banner />
      <button class="btn primary block" type="button" :disabled="busy" @click="doneAccounts">Listo</button>
    </section>

    <section class="hero o2" aria-labelledby="hero-verdict">
      <MonthSwitcher on-dark />
      <div class="verdict">
        <p id="hero-verdict" class="hero-label">{{ verdict }}</p>
        <Money class="hero-figure" :value="summary.saved" big signed />
      </div>
      <div class="balanza" role="list" aria-label="Ingresos y gastos del mes">
        <div class="b-row" role="listitem">
          <span class="b-label">Ingresos</span>
          <span class="b-track" aria-hidden="true"><span class="b-fill in" :style="{ width: `${(summary.income / scaleMax) * 100}%` }" /></span>
          <Money class="b-value" :value="summary.income" />
        </div>
        <div class="b-row" role="listitem">
          <span class="b-label">Gastos</span>
          <span class="b-track" aria-hidden="true"><span class="b-fill out" :style="{ width: `${(summary.spend / scaleMax) * 100}%` }" /></span>
          <Money class="b-value" :value="summary.spend" />
        </div>
      </div>
      <dl class="hero-stats">
        <div>
          <dt>Invertido</dt>
          <dd><Money :value="summary.invested" /></dd>
        </div>
        <div>
          <dt>Saldo a fin de mes</dt>
          <dd><Money :value="summary.balanceEnd" /></dd>
        </div>
      </dl>
    </section>

    <section class="section o4" aria-labelledby="chart-title">
      <div class="section-head">
        <h2 id="chart-title">Últimos 6 meses</h2>
        <span class="muted xsmall">Lo que te sobró cada mes</span>
      </div>
      <div class="panel">
        <NetChart
          :points="series"
          :selected="ui.month"
          :current="currentMonth"
          :available="store.months.value"
          @select="ui.month = $event"
        />
      </div>
    </section>
    </div>
    <div class="col col-b">
    <section v-if="insights.length" class="section insights o3" aria-labelledby="ins-title">
      <h2 id="ins-title" class="sr-only">Lo más destacado</h2>
      <ul class="group">
        <li v-for="(i, k) in insights" :key="k">
          <button
            v-if="i.kind === 'category-up' || i.kind === 'category-down'"
            type="button"
            class="row"
            @click="openCategory(i.category)"
          >
            <Icon :name="insightIcon(i)" :size="20" class="ins-icon" :class="i.kind" />
            <span class="row-main">{{ insightText(i) }}</span>
            <Icon name="chevron-right" :size="18" class="muted" />
          </button>
          <div v-else class="row">
            <Icon :name="insightIcon(i)" :size="20" class="ins-icon" />
            <span class="row-main">{{ insightText(i) }}</span>
          </div>
        </li>
      </ul>
    </section>



    <section class="section o5" aria-labelledby="cat-title">
      <div class="section-head">
        <h2 id="cat-title">En qué se fue</h2>
        <Money class="muted small" :value="summary.spend" />
      </div>
      <CategoryBars v-if="summary.byCategory.length" :items="summary.byCategory" :total="summary.spend" @open="openCategory" />
      <p v-else class="panel muted">Este mes no hay gastos.</p>
    </section>

    <section class="section o6" aria-labelledby="subs-title">
      <div class="section-head">
        <h2 id="subs-title">Cargos que se repiten</h2>
        <span v-if="subs.length" class="muted small num">{{ fmt(subsTotal) }} al mes</span>
      </div>
      <ul v-if="subs.length" class="group">
        <li v-for="s in subs" :key="s.merchant" class="row">
          <span class="row-main">
            <span class="ellipsis">{{ s.merchant }}</span>
            <span class="muted xsmall">Visto en {{ s.months }} meses</span>
          </span>
          <Money :value="s.monthly" />
        </li>
      </ul>
      <p v-else class="panel muted small">
        Aún no hay ninguno: aparecen cuando un mismo cargo, con un importe parecido, se repite al menos dos meses.
      </p>
    </section>
    </div>
  </div>
</template>

<style scoped>
.resumen {
  display: grid;
  gap: 24px;
  grid-template-columns: minmax(0, 1fr);
}
/* Móvil: las columnas no existen (display: contents) y el orden lo marca .oN */
.col {
  display: contents;
}
.o1 { order: 1; }
.o2 { order: 2; }
.o3 { order: 3; }
.o4 { order: 4; }
.o5 { order: 5; }
.o6 { order: 6; }
.accounts {
  display: grid;
  gap: 12px;
  border-color: var(--accent);
  border-width: 2px;
}
.hero {
  display: grid;
  gap: 18px;
  margin: 0 -16px;
  padding: 8px 12px 22px;
  background: var(--hero);
  color: var(--hero-text);
  border-radius: 0 0 var(--r-lg) var(--r-lg);
}
.verdict {
  display: grid;
  gap: 6px;
  padding: 0 8px;
}
.hero-label {
  color: var(--hero-text-2);
  font-size: var(--fs-md);
}
.hero-figure {
  font-size: var(--fs-hero);
}
.balanza {
  display: grid;
  gap: 10px;
  padding: 0 8px;
}
.b-row {
  display: grid;
  grid-template-columns: 4.6em minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  font-size: var(--fs-sm);
}
.b-label {
  color: var(--hero-text-2);
}
.b-track {
  height: 10px;
  border-radius: 5px;
  background: var(--hero-track);
  overflow: hidden;
}
.b-fill {
  display: block;
  height: 100%;
  border-radius: 0 5px 5px 0;
  transition: width calc(var(--dur) * 2) var(--ease);
}
.b-fill.in {
  background: #fff;
}
.b-fill.out {
  background: rgb(255 255 255 / 0.5);
}
.b-value {
  font-weight: 600;
  min-width: 6.2em;
  text-align: right;
}
.hero-stats {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
  margin: 0 8px;
  padding-top: 14px;
  border-top: 1px solid var(--hero-track);
}
.hero-stats dt {
  color: var(--hero-text-2);
  font-size: var(--fs-xs);
}
.hero-stats dd {
  margin: 2px 0 0;
  font-weight: 600;
}
.ins-icon {
  flex: none;
  color: var(--primary);
}
.ins-icon.category-up {
  color: var(--neg);
}
.ins-icon.category-down {
  color: var(--pos);
}
@media (min-width: 600px) {
  .hero {
    margin: 0;
    border-radius: var(--r-lg);
    padding: 12px 16px 24px;
  }
}
@media (min-width: 1000px) {
  .resumen {
    grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr);
    align-items: start;
  }
  .col {
    display: grid;
    gap: 24px;
    align-content: start;
    min-width: 0;
  }
}
</style>
