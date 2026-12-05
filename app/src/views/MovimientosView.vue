<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { isEstimated } from "../core/plans/plans";
import EmptyState from "../components/EmptyState.vue";
import Icon from "../components/Icon.vue";
import Money from "../components/Money.vue";
import MonthSwitcher from "../components/MonthSwitcher.vue";
import Sheet from "../components/Sheet.vue";
import { categoriesFor, isOwnCounterparty, merchantOf } from "../core/categorize";
import { cashDelta, toEur } from "../core/money";
import { monthOf } from "../core/reports";
import type { Kind, Tx } from "../core/types";
import { store } from "../store";
import { categoryIcon, confirmDialog, dayLabel, errorText, fmt, maskIban, notify, ui } from "../ui";

const KIND_LABEL: Record<Kind, string> = {
  gasto: "Gasto",
  ingreso: "Ingreso",
  interno: "Entre mis cuentas",
  inversion: "Inversión",
  otro: "Otro",
};
const FILTERS: { key: Kind | "todos"; label: string }[] = [
  { key: "todos", label: "Todos" },
  { key: "gasto", label: "Gastos" },
  { key: "ingreso", label: "Ingresos" },
  { key: "inversion", label: "Inversión" },
  { key: "interno", label: "Entre mis cuentas" },
];

const filter = ref<Kind | "todos">(ui.category ? "gasto" : "todos");
const query = ref("");
// Con varios bancos, se puede ver solo una cuenta
const account = ref("");
const accounts = computed(() => [...new Set(store.data.value.transactions.map((t) => t.account))].sort((a, b) => a.localeCompare(b, "es")));
watch(accounts, (list) => {
  if (account.value && !list.includes(account.value)) account.value = "";
});

const concept = (t: Tx) => {
  const base = merchantOf(t) || t.sourceType || "Movimiento";
  if (t.op === "sell") return `Venta de ${base}`;
  if (t.op === "subscription") return `${toEur(cashDelta(t)) < 0 ? "Reserva de IPO" : "Devolución de IPO"}: ${base}`;
  if (t.op === "buy") {
    if (isEstimated(t)) return t.source === "plan" ? `Plan de inversión (estimada): ${base}` : `Compra apuntada (estimada): ${base}`;
    if (/SAVINGS_PLAN/i.test(t.sourceType)) return `Plan de inversión: ${base}`;
    return t.recurring ? base : `Compra de ${base}`;
  }
  return base;
};
const amountOf = (t: Tx) => toEur(cashDelta(t));

const rows = computed(() => {
  const q = query.value.trim().toUpperCase();
  return store.data.value.transactions.filter(
    (t) =>
      monthOf(t.date) === ui.month &&
      (!account.value || t.account === account.value) &&
      (filter.value === "todos" || t.kind === filter.value) &&
      (!ui.category || t.category === ui.category) &&
      (!q || concept(t).toUpperCase().includes(q) || t.category.toUpperCase().includes(q)),
  );
});
const groups = computed(() => {
  const out: { date: string; items: Tx[]; total: number }[] = [];
  for (const t of rows.value) {
    const last = out[out.length - 1];
    if (last && last.date === t.date) {
      last.items.push(t);
      last.total += amountOf(t);
    } else out.push({ date: t.date, items: [t], total: amountOf(t) });
  }
  return out;
});
const filtered = computed(() => filter.value !== "todos" || !!ui.category || !!query.value.trim() || !!account.value);
function clearFilters() {
  filter.value = "todos";
  account.value = "";
  ui.category = "";
  query.value = "";
}
watch(
  () => ui.tab,
  (t) => {
    if (t !== "movimientos") ui.category = "";
  },
);

// ---------- Detalle ----------
const selectedId = ref<string | null>(null);
const selected = computed(() => store.data.value.transactions.find((t) => t.id === selectedId.value) ?? null);
const draftCategory = ref("");
const applyAll = ref(true);
const busy = ref(false);
const isTransfer = computed(() => !!selected.value && (selected.value.op === "transfer_in" || selected.value.op === "transfer_out"));
const isOwn = computed(
  () =>
    !!selected.value &&
    isOwnCounterparty(selected.value.counterpartyName, selected.value.counterpartyIban, store.data.value.settings),
);

function open(t: Tx) {
  selectedId.value = t.id;
  draftCategory.value = t.category;
  applyAll.value = true;
}
const close = () => (selectedId.value = null);

/** Compra estimada (de un plan o apuntada a mano): quitarla si no se hizo. La de un plan no se vuelve a apuntar. */
async function removeEstimate() {
  const t = selected.value;
  if (!t || !isEstimated(t)) return;
  const ok = await confirmDialog({
    title: "Quitar la compra estimada",
    body: t.source === "plan" ? "Se quita de tu cartera y el plan no la volverá a apuntar." : "Se quita de tu cartera.",
    confirm: "Quitar",
    danger: true,
  });
  if (!ok) return;
  try {
    await store.removeEstimate(t.id);
    close();
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  }
}

async function saveCategory() {
  const t = selected.value;
  if (!t || draftCategory.value === t.category) return close();
  busy.value = true;
  try {
    const n = await store.setCategory(t.id, draftCategory.value, applyAll.value && !!merchantOf(t));
    close();
    notify(n > 1 ? `Categoría cambiada en ${n} movimientos` : "Categoría cambiada", {
      action: { label: "Deshacer", run: () => store.undo().then(() => notify("Cambio deshecho")) },
    });
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
}

async function toggleOwn() {
  const t = selected.value;
  if (!t) return;
  busy.value = true;
  try {
    const wasOwn = isOwn.value;
    await store.setOwnAccount({ name: t.counterpartyName, iban: t.counterpartyIban }, !wasOwn);
    notify(wasOwn ? "Ya no se trata como cuenta tuya" : "Marcada como cuenta tuya: sus traspasos no cuentan como gasto ni ingreso", {
      action: { label: "Deshacer", run: () => store.undo().then(() => notify("Cambio deshecho")) },
    });
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="movs">
    <div class="toolbar">
      <MonthSwitcher />
      <label class="search">
        <Icon name="search" :size="20" />
        <span class="sr-only">Buscar</span>
        <input v-model="query" type="search" class="input" placeholder="Buscar comercio o categoría" enterkeyhint="search" />
      </label>
      <div class="chips" data-scroll-x role="group" aria-label="Filtrar por tipo">
        <button
          v-for="f in FILTERS"
          :key="f.key"
          type="button"
          class="chip"
          :aria-pressed="filter === f.key"
          @click="filter = f.key"
        >
          {{ f.label }}
        </button>
      </div>
      <label v-if="accounts.length > 1" class="field">
        <span class="sr-only">Cuenta</span>
        <select v-model="account" class="select" data-testid="account-filter">
          <option value="">Todas las cuentas</option>
          <option v-for="a in accounts" :key="a" :value="a">{{ a }}</option>
        </select>
      </label>
      <div v-if="ui.category" class="active-filter">
        <span>Categoría: <strong>{{ ui.category }}</strong></span>
        <button class="btn ghost small" type="button" @click="ui.category = ''">Quitar filtro</button>
      </div>
    </div>

    <EmptyState v-if="!groups.length" icon="search" title="No hay movimientos que mostrar">
      {{ filtered ? "Ningún movimiento de este mes coincide con los filtros." : "Este mes no tiene movimientos." }}
      <template v-if="filtered" #actions>
        <button class="btn tonal" type="button" @click="clearFilters">Quitar filtros</button>
      </template>
    </EmptyState>

    <section v-for="g in groups" :key="g.date" class="day" :aria-label="dayLabel(g.date)">
      <header class="day-head">
        <h2>{{ dayLabel(g.date) }}</h2>
        <span class="num muted small">{{ fmt(g.total) }}</span>
      </header>
      <ul class="group">
        <li v-for="t in g.items" :key="t.id">
          <button type="button" class="row" data-testid="tx-row" @click="open(t)">
            <span class="avatar" :class="t.kind" aria-hidden="true"><Icon :name="categoryIcon(t.category)" :size="20" /></span>
            <span class="row-main">
              <span class="ellipsis concept">{{ concept(t) }}</span>
              <span class="muted xsmall">{{ t.kind === "gasto" || t.kind === "ingreso" ? t.category : KIND_LABEL[t.kind] }}</span>
            </span>
            <Money class="amount" :class="{ pos: amountOf(t) > 0 }" :value="amountOf(t)" />
          </button>
        </li>
      </ul>
    </section>

    <Sheet :open="!!selected" :title="selected ? concept(selected) : ''" @close="close">
      <template v-if="selected">
        <dl class="details">
          <div><dt>Importe</dt><dd class="num big">{{ fmt(amountOf(selected)) }}</dd></div>
          <div><dt>Fecha</dt><dd>{{ dayLabel(selected.date) }}</dd></div>
          <div><dt>Tipo</dt><dd>{{ KIND_LABEL[selected.kind] }}</dd></div>
          <div><dt>Cuenta</dt><dd class="wrap">{{ selected.account }}</dd></div>
          <div v-if="selected.counterpartyIban"><dt>IBAN de la otra parte</dt><dd class="num">{{ maskIban(selected.counterpartyIban) }}</dd></div>
          <div v-if="selected.description && selected.description !== selected.name">
            <dt>Concepto</dt><dd class="wrap">{{ selected.description }}</dd>
          </div>
          <div v-if="selected.sourceType && selected.sourceType !== selected.name && !isEstimated(selected)">
            <dt>Según el banco</dt><dd class="muted small wrap">{{ selected.sourceType }}</dd>
          </div>
        </dl>

        <template v-if="isEstimated(selected)">
          <p class="notice info" data-testid="tx-estimated">
            <Icon name="info" :size="20" />
            <span>
              {{ selected.source === "plan" ? "Compra estimada de tu plan de inversión" : "Compra que apuntaste tú" }}: se sustituirá por la
              real al importar el CSV de tu bróker.
            </span>
          </p>
          <button class="btn block" type="button" data-testid="tx-remove-estimate" @click="removeEstimate">Quitar esta compra</button>
        </template>

        <template v-if="categoriesFor(selected.kind).length">
          <label class="field">
            <span>Categoría</span>
            <select v-model="draftCategory" class="select" data-testid="category-select">
              <option v-for="c in categoriesFor(selected.kind)" :key="c" :value="c">{{ c }}</option>
            </select>
          </label>
          <label v-if="merchantOf(selected)" class="check">
            <input v-model="applyAll" type="checkbox" />
            <span>Aplicar también a los demás de «{{ merchantOf(selected) }}» y a los que importes después</span>
          </label>
          <button class="btn primary block" type="button" :disabled="busy" data-testid="save-category" @click="saveCategory">
            Guardar categoría
          </button>
        </template>

        <button v-if="isTransfer" class="btn block" type="button" :disabled="busy" data-testid="toggle-own" @click="toggleOwn">
          <Icon name="swap" :size="20" />
          {{ isOwn ? "No es una cuenta mía" : "Es una cuenta mía" }}
        </button>
      </template>
    </Sheet>
  </div>
</template>

<style scoped>
.movs {
  display: grid;
  gap: 20px;
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
}
.toolbar {
  display: grid;
  gap: 12px;
}
.search {
  position: relative;
  display: block;
}
.search svg {
  position: absolute;
  left: 14px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-2);
  pointer-events: none;
}
.search .input {
  padding-left: 44px;
  border-radius: 999px;
}
.chips {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
  margin: 0 -16px;
  padding: 0 16px 2px;
}
.chips::-webkit-scrollbar {
  display: none;
}
.active-filter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 6px 6px 14px;
  border-radius: var(--r-sm);
  background: var(--primary-soft);
  font-size: var(--fs-sm);
}
.day {
  display: grid;
  gap: 8px;
}
.day-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  padding: 0 4px;
}
.day-head h2 {
  font-family: var(--font-ui);
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--text-2);
}
.avatar {
  display: grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: var(--surface-2);
  color: var(--text-2);
}
.avatar.gasto {
  background: var(--primary-soft);
  color: var(--primary);
}
.avatar.ingreso {
  background: color-mix(in srgb, var(--pos) 16%, var(--surface));
  color: var(--pos);
}
.concept {
  font-weight: 500;
}
.amount {
  font-weight: 600;
}
.details {
  display: grid;
  gap: 10px;
  margin: 0;
}
.details div {
  display: flex;
  justify-content: space-between;
  gap: 16px;
}
.details dt {
  color: var(--text-2);
  flex: none;
}
.details dd {
  margin: 0;
  text-align: right;
  min-width: 0;
}
.details .big {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: var(--fs-lg);
}
@media (min-width: 600px) {
  .chips {
    margin: 0;
    padding: 0 0 2px;
    flex-wrap: wrap;
  }
}
</style>
