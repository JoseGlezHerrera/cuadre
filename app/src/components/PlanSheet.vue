<script setup lang="ts">
/** Crear o editar un plan de inversión: valor, importe, día del mes y, al crearlo, desde cuándo. */
import { computed, ref, useId, watch } from "vue";
import { addDaysIso, deviceIsoDate } from "../core/market/dates";
import { isQueryableIsin } from "../core/market/settings";
import type { InvestmentPlan } from "../core/plans/plans";
import { plans } from "../plans";
import { store } from "../store";
import { errorText, notify } from "../ui";
import Sheet from "./Sheet.vue";

const props = defineProps<{ open: boolean; plan: InvestmentPlan | null; asset?: { isin: string; name: string } | null }>();
const emit = defineEmits<{ close: [] }>();

const uid = useId();
const today = () => deviceIsoDate(new Date());
const isin = ref("");
const amount = ref("");
const day = ref(1);
const start = ref(today());
const error = ref<string | null>(null);
const busy = ref(false);

/** Valores que conoces (los de tus movimientos), con su nombre más reciente. */
const assets = computed(() => {
  const byIsin = new Map<string, { isin: string; name: string; ts: string }>();
  for (const t of store.data.value.transactions) {
    if (!t.symbol || !isQueryableIsin(t.symbol)) continue;
    const prev = byIsin.get(t.symbol);
    if (!prev || t.ts > prev.ts) byIsin.set(t.symbol, { isin: t.symbol, name: t.name || t.symbol, ts: t.ts });
  }
  // Un valor del buscador que aún no tienes
  const a = props.asset;
  if (a && isQueryableIsin(a.isin) && !byIsin.has(a.isin)) byIsin.set(a.isin, { isin: a.isin, name: a.name, ts: "" });
  return [...byIsin.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
});

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    error.value = null;
    if (props.plan) {
      isin.value = props.plan.isin;
      amount.value = props.plan.amount.replace(".", ",");
      day.value = props.plan.day;
    } else {
      isin.value = props.asset?.isin ?? assets.value[0]?.isin ?? "";
      amount.value = "";
      day.value = Number(today().slice(8, 10));
      start.value = today();
    }
  },
  { immediate: true },
);

async function save() {
  if (busy.value) return;
  error.value = null;
  busy.value = true;
  try {
    if (props.plan) {
      await store.editPlan(props.plan.id, { amount: amount.value, day: day.value });
      notify("Plan guardado: los cambios cuentan desde hoy");
    } else {
      const name = assets.value.find((a) => a.isin === isin.value)?.name ?? isin.value;
      await store.createPlan({ isin: isin.value, name, amount: amount.value, day: day.value, start: start.value });
      notify("Plan creado");
    }
    emit("close");
    void plans.process();
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Sheet :open="open" :title="plan ? `Plan de ${plan.name}` : 'Nuevo plan de inversión'" @close="emit('close')">
    <form class="form" @submit.prevent="save">
      <label v-if="!plan" class="field">
        <span>Valor</span>
        <select v-model="isin" class="select" data-testid="plan-asset" required>
          <option v-for="a in assets" :key="a.isin" :value="a.isin">{{ a.name }} ({{ a.isin }})</option>
        </select>
      </label>
      <div class="pair">
        <label class="field">
          <span>Cada mes</span>
          <span class="with-unit">
            <input
              v-model="amount"
              class="input num"
              inputmode="decimal"
              autocomplete="off"
              placeholder="50"
              required
              data-testid="plan-amount"
              :aria-describedby="`${uid}-amount`"
            />
            <span aria-hidden="true">€</span>
          </span>
        </label>
        <label class="field">
          <span>El día</span>
          <select v-model.number="day" class="select" data-testid="plan-day">
            <option v-for="d in 31" :key="d" :value="d">{{ d }}</option>
          </select>
        </label>
      </div>
      <p :id="`${uid}-amount`" class="muted xsmall">
        Si el mes es más corto, el último día. Si cae en fin de semana o festivo, el siguiente día hábil, como hace el
        bróker.
      </p>
      <label v-if="!plan" class="field">
        <span>Empieza</span>
        <input v-model="start" class="input" type="date" :min="addDaysIso(today(), -365)" :max="addDaysIso(today(), 365)" required data-testid="plan-start" />
      </label>
      <p v-else class="muted small">Los cambios cuentan desde hoy: las compras ya apuntadas no se tocan.</p>
      <p v-if="error" class="notice error" role="alert"><span>{{ error }}</span></p>
      <button class="btn primary block" type="submit" :disabled="busy || (!plan && !isin)" data-testid="plan-save">
        {{ plan ? "Guardar cambios" : "Crear plan" }}
      </button>
    </form>
  </Sheet>
</template>

<style scoped>
.form {
  display: grid;
  gap: 12px;
}
.pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 7em);
  gap: 10px;
}
.with-unit {
  display: flex;
  align-items: center;
  gap: 8px;
}
.with-unit .input {
  flex: 1;
  min-width: 0;
}
.form p {
  margin: 0;
}
</style>
