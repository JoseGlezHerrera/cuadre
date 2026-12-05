<script setup lang="ts">
/**
 * «Apuntar una compra» desde el buscador: la compra que acabas de hacer en tu bróker, para verla ya en tu
 * cartera. Queda como estimada y, al importar el CSV del bróker, la real la sustituye (mismo valor e importe).
 */
import { computed, ref, watch } from "vue";
import { addDaysIso, deviceIsoDate } from "../core/market/dates";
import { DECIMAL_RE, big } from "../core/money";
import type { Listing } from "../core/market/types";
import { market } from "../market";
import { store } from "../store";
import { errorText, notify, shares } from "../ui";
import Sheet from "./Sheet.vue";

const props = defineProps<{ open: boolean; listing: Listing | null; priceEur: string | null }>();
const emit = defineEmits<{ close: [] }>();

const today = () => deviceIsoDate(new Date());
const date = ref(today());
const amount = ref("");
const price = ref("");
const error = ref<string | null>(null);
const busy = ref(false);

/** Precio actual en euros (con el cambio del BCE si cotiza en otra moneda), para rellenar el campo. */
function currentEur(): string {
  const l = props.listing;
  const q = l ? market.quoteOf(l.code) : undefined;
  if (!q) return props.priceEur ?? "";
  if (q.currency === "EUR") return q.price;
  const cur = q.currency === "GBX" ? "GBP" : q.currency;
  const r = market.rateOf(cur);
  if (!r) return "";
  const units = q.currency === "GBX" ? big(q.price).div(100) : big(q.price);
  return units.div(r.perEur).round(4).toFixed();
}

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    error.value = null;
    date.value = today();
    amount.value = "";
    price.value = currentEur().replace(".", ",");
  },
);

const preview = computed(() => {
  const a = amount.value.trim().replace(",", ".");
  const p = price.value.trim().replace(",", ".");
  if (!DECIMAL_RE.test(a) || !DECIMAL_RE.test(p) || !big(p).gt(0) || !big(a).gt(0)) return null;
  return big(a).div(p).round(6).toFixed();
});

async function save() {
  const l = props.listing;
  if (!l?.isin || busy.value) return;
  error.value = null;
  busy.value = true;
  try {
    await store.addManualBuy({ isin: l.isin, name: l.name, date: date.value, amount: amount.value, price: price.value });
    notify("Compra apuntada: se cuadrará con tu CSV");
    emit("close");
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Sheet :open="open && !!listing" :title="`Apuntar una compra de ${listing?.name ?? ''}`" @close="emit('close')">
    <form class="form" @submit.prevent="save">
      <label class="field">
        <span>Fecha</span>
        <input v-model="date" class="input" type="date" :min="addDaysIso(today(), -366)" :max="today()" required data-testid="buy-date" />
      </label>
      <div class="pair">
        <label class="field">
          <span>Importe (€)</span>
          <input v-model="amount" class="input num" inputmode="decimal" autocomplete="off" placeholder="100" required data-testid="buy-amount" />
        </label>
        <label class="field">
          <span>Precio por acción (€)</span>
          <input v-model="price" class="input num" inputmode="decimal" autocomplete="off" required data-testid="buy-price" />
        </label>
      </div>
      <p class="muted small" data-testid="buy-preview">
        {{ preview ? `Son ${shares(preview)} acciones.` : "Escribe el importe y el precio." }} Queda como estimada hasta que importes
        el CSV de tu bróker con la compra real.
      </p>
      <p v-if="error" class="notice error" role="alert"><span>{{ error }}</span></p>
      <button class="btn primary block" type="submit" :disabled="busy" data-testid="buy-save">Apuntar compra</button>
    </form>
  </Sheet>
</template>

<style scoped>
.form {
  display: grid;
  gap: 12px;
}
.form p {
  margin: 0;
}
.pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
}
</style>
