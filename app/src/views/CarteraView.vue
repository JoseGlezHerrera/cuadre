<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import AllocationBar from "../components/AllocationBar.vue";
import EmptyState from "../components/EmptyState.vue";
import Icon from "../components/Icon.vue";
import InstrumentSheet from "../components/InstrumentSheet.vue";
import Money from "../components/Money.vue";
import MarketSection from "../components/MarketSection.vue";
import PlansSection from "../components/PlansSection.vue";
import SellSheet from "../components/SellSheet.vue";
import { ERROR_HELP, ago, exchangeName, fxText, nativeMoney, priceNote, whenText } from "../core/market/labels";
import type { LivePrice } from "../core/market/valuation";
import { big, type Big } from "../core/money";
import { isEstimated } from "../core/plans/plans";
import { portfolioView } from "../core/reports";
import { harvestIdeas, simulate, type Simulation } from "../core/simulate";
import { market } from "../market";
import { askKey, enableQuotes } from "../marketUi";
import { store } from "../store";
import { dateShort, errorText, fmt, notify, pct, shares } from "../ui";

// Precio de cada posición: automático (cotizaciones en línea), a mano o, con ellas encendidas y sin
// cotización, el de tu última operación. Apagadas, solo el que pones a mano (como siempre).
const view = computed(() => portfolioView(store.data.value.transactions, market.priceEntries.value));
const fee = computed(() => store.data.value.settings.sellFee);
const priceMap = computed(() => new Map(market.priceEntries.value.map((p) => [p.symbol, p.price])));
const eur = (b: Big) => Number(b.round(2).toString());
const missing = computed(() => view.value.positions.filter((p) => p.price == null).length);

// ---------- Cotizaciones en línea ----------
const on = computed(() => market.enabled.value);
const now = computed(() => market.now.value);
const liveOf = (symbol: string): LivePrice | undefined => market.livePrices.value.get(symbol);
const isAuto = (l: LivePrice | undefined) => !!l && (l.source === "live" || l.source === "nav");
const autos = computed(() => (on.value ? view.value.positions.map((p) => liveOf(p.symbol)).filter(isAuto) as LivePrice[] : []));
const withoutAuto = computed(() => (on.value ? view.value.positions.filter((p) => !isAuto(liveOf(p.symbol))) : []));
const staleCount = computed(() => autos.value.filter((l) => l.status === "stale").length);
const day = computed(() =>
  on.value ? market.dayChanges(view.value.positions.map((p) => ({ symbol: p.symbol, shares: big(p.shares) }))) : null,
);
const liveStatus = computed(() => {
  if (!autos.value.length) return null;
  const latest = autos.value.map((l) => l.at).sort()[autos.value.length - 1];
  const moving = autos.value.some((l) => l.status === "fresh");
  return moving
    ? `En bolsa, con 15–20 min de retraso. Último precio: ${whenText(latest, now.value)}.`
    : `Mercados cerrados. Últimos precios: ${whenText(latest, now.value)}.`;
});
const updatedText = computed(() => {
  const at = market.cache.value.lastRefresh;
  return at ? `Actualizado ${ago(at, now.value)}.` : "";
});
const marketError = computed(() => {
  if (!on.value) return null;
  if (market.keyState.value === "none") return { text: "Falta tu clave de EODHD para pedir los precios.", key: true };
  const e = market.cache.value.lastError;
  if (!e) return null;
  return { text: ERROR_HELP[e.kind] ?? e.message, key: e.kind === "unauthorized" || e.kind === "no-key" };
});

async function refreshNow() {
  const r = await market.refresh({ force: true });
  if (r.status === "ok") notify(r.updated ? "Precios actualizados" : "Ya tenías los últimos precios");
  else if (r.status === "no-key") notify("Falta tu clave de EODHD", { kind: "error", action: { label: "Poner clave", run: askKey } });
  else if (r.status !== "off") {
    const kind = r.error?.kind;
    notify((kind && ERROR_HELP[kind]) || r.error?.message || "No se pudieron actualizar los precios", { kind: r.status === "cooling" ? "info" : "error" });
  }
}

/** Por posición: de dónde sale su precio y, si no cotiza en euros, el cambio aplicado. */
const quotes = computed(() => {
  const out = new Map<string, { live: LivePrice; note: ReturnType<typeof priceNote>; fx: string }>();
  if (!on.value) return out;
  for (const p of view.value.positions) {
    const l = liveOf(p.symbol);
    if (l) out.set(p.symbol, { live: l, note: priceNote(l, now.value), fx: l.rate ? `${nativeMoney(l.nativePrice, l.currency)} al cambio: ${fxText(l)}` : "" });
  }
  return out;
});
const offerQuotes = computed(() => !on.value && market.supported && missing.value > 0 && !store.data.value.settings.market.consentAt);

/** Compras estimadas de tus planes que siguen en cada posición (hasta que llegue el CSV con las reales). */
const estimatedBySymbol = computed(() => {
  const m = new Map<string, number>();
  for (const t of store.data.value.transactions) if (isEstimated(t)) m.set(t.symbol, (m.get(t.symbol) ?? 0) + 1);
  return m;
});

const instrumentFor = ref<string | null>(null);
const instrumentName = computed(() => view.value.positions.find((p) => p.symbol === instrumentFor.value)?.name ?? "");
const quoteLabel = (l: LivePrice | undefined) => (l?.code ? `${l.code}, ${exchangeName(l.code)}` : "Elegir cotización");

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
          <div v-if="day && day.total">
            <dt>{{ day.anyToday ? "Hoy" : "Última sesión" }}</dt>
            <dd data-testid="day-change">
              <Money :value="eur(day.total)" signed tone />
              <span v-if="day.totalPct != null" class="muted xsmall"> ({{ pct(day.totalPct, 2) }})</span>
            </dd>
          </div>
          <div>
            <dt>Rentabilidad anual</dt>
            <dd class="num">{{ pct(view.xirr) }}</dd>
          </div>
        </dl>

        <div v-if="on" class="live" data-testid="live-status">
          <p class="live-text small">
            <span v-if="liveStatus">{{ liveStatus }}</span>
            <span v-else>Aún no hay precios automáticos.</span>{{ " " }}<span class="muted">{{ updatedText }}</span>
          </p>
          <button
            class="btn tonal small"
            type="button"
            data-testid="market-refresh"
            :disabled="market.refreshing.value"
            :aria-busy="market.refreshing.value"
            @click="refreshNow"
          >
            <Icon name="refresh" :size="18" />
            Actualizar
          </button>
        </div>
        <p v-if="marketError" class="notice error" role="status" data-testid="market-error">
          <Icon name="alert" :size="20" />
          <span>{{ marketError.text }}</span>
          <button v-if="marketError.key" class="btn ghost small" type="button" @click="askKey">Poner clave</button>
        </p>
        <p v-if="staleCount" class="notice" data-testid="market-stale">
          <Icon name="alert" :size="20" />
          <span>
            {{ staleCount === 1 ? "Un precio está desactualizado" : `${staleCount} precios están desactualizados` }}: puede ser un
            festivo, un valor sin negociación o un fallo del proveedor. Abajo ves de cuándo es cada uno.
          </span>
        </p>
        <p v-if="withoutAuto.length" class="notice" data-testid="market-fallback">
          <Icon name="info" :size="20" />
          <span>
            Sin precio automático: {{ withoutAuto.map((p) => p.name).join(", ") }}. Se usa el precio que pusiste a mano o el de
            tu última operación; nunca uno inventado.
          </span>
        </p>
        <p v-if="!on && missing" class="notice">
          <Icon name="info" :size="20" />
          <span>Falta el precio actual de {{ missing }} {{ missing === 1 ? "posición" : "posiciones" }}: el CSV no trae cotizaciones. Cópialo de la app de tu bróker.</span>
        </p>
        <p v-if="offerQuotes" class="notice info" data-testid="market-offer">
          <Icon name="globe" :size="20" />
          <span>¿Sin copiar precios? Con las cotizaciones en línea, Cuadre los pone solo (solo envía ISIN y símbolos).</span>
          <button class="btn ghost small" type="button" @click="enableQuotes">Ver cómo</button>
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
              <span v-if="p.pnl != null" class="xsmall">
                <Money :value="p.pnl" signed tone /><span v-if="p.cost > 0" class="muted"> ({{ pct(p.pnl / p.cost) }})</span>
              </span>
              <span v-else class="muted xsmall">Sin precio</span>
              <span v-if="day?.bySymbol.get(p.symbol)" class="xsmall" data-testid="position-day">
                <span class="muted">{{ (day.bySymbol.get(p.symbol)!.today ? "Hoy" : "Última sesión") + "\u00a0" }}</span>
                <Money :value="eur(day.bySymbol.get(p.symbol)!.eur)" signed tone /><span
                  v-if="day.bySymbol.get(p.symbol)!.pct != null"
                  class="muted"
                >{{ ` (${pct(day.bySymbol.get(p.symbol)!.pct, 2)})` }}</span>
              </span>
            </div>
          </header>
          <div v-if="quotes.get(p.symbol)" class="quote" data-testid="position-quote">
            <p class="quote-note small" :class="quotes.get(p.symbol)!.note.tone">
              <Icon v-if="quotes.get(p.symbol)!.note.tone === 'warn'" name="alert" :size="16" />
              <span>{{ quotes.get(p.symbol)!.note.text }}</span>
            </p>
            <p v-if="quotes.get(p.symbol)!.fx" class="muted xsmall">{{ quotes.get(p.symbol)!.fx }}</p>
          </div>
          <button
            v-if="on"
            class="btn ghost small quote-pick"
            type="button"
            :data-testid="`instrument-${p.symbol}`"
            :aria-label="`Cotización de ${p.name}: ${quoteLabel(liveOf(p.symbol))}. Cambiar`"
            @click="instrumentFor = p.symbol"
          >
            <Icon name="pin" :size="18" />
            <span class="ellipsis">{{ quoteLabel(liveOf(p.symbol)) }}</span>
          </button>
          <p v-if="estimatedBySymbol.get(p.symbol)" class="muted xsmall" data-testid="position-estimated">
            Incluye {{ estimatedBySymbol.get(p.symbol) }}
            {{ estimatedBySymbol.get(p.symbol) === 1 ? "compra estimada" : "compras estimadas" }} de tu plan: se cuadrarán con tu
            CSV.
          </p>
          <dl class="pos-stats">
            <div><dt>Coste total</dt><dd><Money :value="p.cost" /></dd></div>
            <div><dt>Coste medio</dt><dd><Money :value="p.avgPrice" /></dd></div>
            <div v-if="perPosition.get(p.symbol)">
              <dt>Si vendes hoy, neto</dt>
              <dd><Money :value="eur(perPosition.get(p.symbol)!.netProfit)" signed tone /></dd>
            </div>
          </dl>
          <form v-if="!on || !isAuto(liveOf(p.symbol))" class="price" @submit.prevent="savePrice(p.symbol)">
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

    <MarketSection />
    <PlansSection />

    <SellSheet :symbol="sellSymbol" @close="sellSymbol = null" />
    <InstrumentSheet :isin="instrumentFor" :name="instrumentName" @close="instrumentFor = null" />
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
.live {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.live-text {
  flex: 1 1 14em;
  margin: 0;
}
.live .btn {
  flex: none;
}
.quote {
  display: grid;
  gap: 2px;
}
.quote p {
  margin: 0;
}
.quote-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.quote-note svg {
  flex: none;
  margin-top: 2px;
  color: var(--warn);
}
.quote-note.ok {
  color: var(--text);
}
.quote-note.info {
  color: var(--text-2);
}
/* El icono, alineado con el texto de la tarjeta (el botón conserva su zona táctil) */
.btn.small.quote-pick {
  justify-self: start;
  max-width: calc(100% + 9px);
  margin-left: -9px;
  padding-left: 8px;
}
</style>
