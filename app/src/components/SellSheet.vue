<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Big } from "../core/money";
import { priceNote } from "../core/market/labels";
import { priceForNetProfit, simulate, type Simulation } from "../core/simulate";
import { market } from "../market";
import { store } from "../store";
import { errorText, fmt, notify, pct, shares as fmtShares } from "../ui";
import Icon from "./Icon.vue";
import Money from "./Money.vue";
import Sheet from "./Sheet.vue";

const props = defineProps<{ symbol: string | null }>();
const emit = defineEmits<{ close: [] }>();

const eur = (b: Big) => Number(b.round(2).toString());
const sharesInput = ref("");
const priceInput = ref("");
const targetInput = ref("");
const targetPrice = ref<string | null>(null);
const targetError = ref<string | null>(null);

const data = computed(() => store.data.value);
// Precio de partida: el efectivo de la cartera (automático si las cotizaciones en línea están encendidas)
const live = computed(() => (props.symbol ? market.livePrices.value.get(props.symbol) : undefined));
const automatic = computed(() => market.enabled.value && !!live.value && (live.value.source === "live" || live.value.source === "nav"));
const storedPrice = computed(() => live.value?.priceEur ?? data.value.prices.find((p) => p.symbol === props.symbol)?.price ?? "");
const liveNote = computed(() => (automatic.value && live.value ? priceNote(live.value, market.now.value).text : ""));

function run(sh: string, price: string): { ok: true; sim: Simulation } | { ok: false; error: string } {
  try {
    return {
      ok: true,
      sim: simulate(data.value.transactions, [{ symbol: props.symbol!, shares: sh, price }], { fee: data.value.settings.sellFee }),
    };
  } catch (e) {
    return { ok: false, error: errorText(e) };
  }
}
// Datos de la posición (precio cualquiera: solo interesa nombre y acciones)
const position = computed(() => {
  if (!props.symbol) return null;
  const r = run("all", "1");
  return r.ok ? r.sim.sales[0] : null;
});

watch(
  () => props.symbol,
  (sym) => {
    if (!sym) return;
    sharesInput.value = "";
    priceInput.value = storedPrice.value
      ? Number(storedPrice.value).toLocaleString("es-ES", { maximumFractionDigits: 6, useGrouping: false })
      : "";
    targetInput.value = "";
    targetPrice.value = null;
    targetError.value = null;
  },
  { immediate: true },
);

const result = computed(() => (props.symbol && priceInput.value.trim() ? run(sharesInput.value.trim() || "all", priceInput.value) : null));
const sim = computed(() => (result.value?.ok ? result.value.sim : null));
const sale = computed(() => sim.value?.sales[0] ?? null);
const priceDiffers = computed(() => {
  const v = priceInput.value.trim().replace(",", ".");
  return !!v && !!sim.value && Number(v) !== Number(storedPrice.value);
});

function calcTarget() {
  targetPrice.value = null;
  targetError.value = null;
  if (!targetInput.value.trim()) return;
  try {
    const p = priceForNetProfit(
      data.value.transactions,
      { symbol: props.symbol!, shares: sharesInput.value.trim() || "all" },
      targetInput.value,
      { fee: data.value.settings.sellFee },
    );
    targetPrice.value = fmt(eur(p));
  } catch (e) {
    targetError.value = errorText(e);
  }
}

async function savePrice() {
  try {
    await store.setPrice(props.symbol!, priceInput.value);
    notify("Precio guardado");
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  }
}
</script>

<template>
  <Sheet :open="!!symbol" :title="position ? `¿Y si vendo ${position.name}?` : 'Simular una venta'" @close="emit('close')">
    <template v-if="position">
      <div class="inputs">
        <label class="field">
          <span>Acciones (tienes {{ fmtShares(position.heldShares.toFixed()) }})</span>
          <input v-model="sharesInput" class="input num" inputmode="decimal" autocomplete="off" placeholder="Todas" data-testid="sell-shares" />
        </label>
        <label class="field">
          <span>Precio por acción</span>
          <input
            v-model="priceInput"
            class="input num"
            inputmode="decimal"
            autocomplete="off"
            placeholder="0,00"
            data-testid="sell-price"
            :aria-invalid="result && !result.ok ? 'true' : undefined"
          />
        </label>
      </div>
      <p v-if="liveNote" class="muted xsmall" data-testid="sell-live-note">Precio automático. {{ liveNote }}.</p>

      <p v-if="!priceInput.trim()" class="muted">Escribe el precio al que venderías para ver el resultado.</p>
      <div v-else-if="result && !result.ok" class="notice error" role="alert">
        <Icon name="alert" :size="20" /><span>{{ result.error }}</span>
      </div>

      <template v-else-if="sim && sale">
        <div class="outcome" data-testid="sell-result" aria-live="polite">
          <div>
            <span class="muted small">Entraría en tu cuenta</span>
            <Money class="figure-l" :value="eur(sim.proceeds)" />
          </div>
          <div>
            <span class="muted small">Beneficio después de impuestos</span>
            <Money class="figure-l" :value="eur(sim.netProfit)" signed tone />
          </div>
        </div>

        <table class="table">
          <tbody>
            <tr><td>Venta de {{ fmtShares(sale.shares.toFixed()) }} a {{ fmt(Number(sale.price.toFixed(6))) }}</td><td><Money :value="eur(sale.gross)" /></td></tr>
            <tr><td>Comisión del bróker</td><td><Money :value="-eur(sale.fee)" /></td></tr>
            <tr><td>Lo que te costaron (FIFO, con comisiones)</td><td><Money :value="-eur(sale.costBasis)" /></td></tr>
            <tr class="total"><td>{{ sim.gain.gte(0) ? "Ganancia" : "Pérdida" }} antes de impuestos</td><td><Money :value="eur(sim.gain)" signed tone /></td></tr>
            <tr v-if="sim.tax.gte(0)">
              <td>IRPF estimado<span v-if="sim.effectiveRate != null" class="muted small"> ({{ pct(sim.effectiveRate) }})</span></td>
              <td><Money :value="-eur(sim.tax)" /></td>
            </tr>
            <tr v-else>
              <td>Te ahorrarías de IRPF <span class="muted small">(compensa ganancias de {{ sim.year }})</span></td>
              <td><Money :value="eur(sim.tax.abs())" tone /></td>
            </tr>
            <tr class="total"><td>Beneficio neto</td><td><Money :value="eur(sim.netProfit)" signed tone /></td></tr>
          </tbody>
        </table>

        <p class="muted small">
          Para no perder dinero tendrías que vender a {{ fmt(eur(sale.breakEven)) }} o más.
          <template v-if="sim.tax.gt(0)">El impuesto se paga en la Renta de {{ sim.year }}, que se presenta en {{ sim.year + 1 }}.</template>
          <template v-if="sim.pendingLossesAfter.gt(0)">
            Te quedarían {{ fmt(eur(sim.pendingLossesAfter)) }} de pérdidas para compensar en los próximos cuatro años.
          </template>
        </p>

        <div v-for="w in sim.warnings" :key="w" class="notice"><Icon name="alert" :size="20" /><span>{{ w }}</span></div>

        <details>
          <summary>Qué compras venderías (FIFO)</summary>
          <ul class="lots">
            <li v-for="l in sale.lots" :key="l.buyId">
              <span>{{ l.date }}: {{ fmtShares(l.shares.toFixed()) }} acc.</span>
              <span class="muted small num">{{ fmt(eur(l.cost)) }}, hace {{ l.days }} días</span>
            </li>
          </ul>
        </details>

        <form class="target" @submit.prevent="calcTarget">
          <label class="field">
            <span>¿A qué precio tendría que vender para ganar…?</span>
            <span class="row-in">
              <input v-model="targetInput" class="input num" inputmode="decimal" placeholder="€ netos" data-testid="sell-target" />
              <button class="btn tonal" type="submit">Calcular</button>
            </span>
          </label>
          <p v-if="targetPrice" class="small" data-testid="sell-target-result" aria-live="polite">
            Necesitas vender a <strong>{{ targetPrice }}</strong> por acción.
          </p>
          <p v-if="targetError" class="small neg" role="alert">{{ targetError }}</p>
        </form>

        <button v-if="priceDiffers && !automatic" class="btn block" type="button" @click="savePrice">Guardar {{ priceInput }} € como precio actual</button>
      </template>

      <p class="muted xsmall">
        Comisión por venta de {{ fmt(Number(data.settings.sellFee)) }} (se cambia en Ajustes); no incluye el diferencial
        de precio del mercado. IRPF estimado para residentes en España (territorio común) sobre lo que ya has realizado
        este año según tus datos, sin pérdidas de años anteriores. No es asesoramiento fiscal.
      </p>
    </template>
  </Sheet>
</template>

<style scoped>
.inputs {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
}
.outcome {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
  padding: 14px;
  border-radius: var(--r-md);
  background: var(--surface-2);
}
.outcome div {
  display: grid;
  gap: 4px;
}
.figure-l {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: var(--fs-xl);
}
details summary {
  cursor: pointer;
  min-height: 44px;
  display: flex;
  align-items: center;
  font-weight: 600;
}
.lots {
  list-style: none;
  margin: 0;
  padding: 0;
}
.lots li {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
  border-top: 1px solid var(--line);
}
.row-in {
  display: flex;
  gap: 8px;
}
.row-in .input {
  flex: 1;
  min-width: 0;
}
</style>
