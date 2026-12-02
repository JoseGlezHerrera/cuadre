<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { cleanText } from "../core/import/bytes";
import { parseWithProfile, previewRows } from "../core/import/generic";
import type { Cell } from "../core/import/values";
import { toEur, big } from "../core/money";
import type { DateOrder, DecimalMark, ImportProfile } from "../core/types";
import { importBusy, showImportReport } from "../importFlow";
import { store } from "../store";
import { dateShort, errorText, fmt, pendingMapping } from "../ui";
import Icon from "./Icon.vue";
import Sheet from "./Sheet.vue";

const p = computed(() => pendingMapping.value);
const close = () => {
  if (!busy.value) pendingMapping.value = null;
};

const date = ref(-1);
const description = ref(-1);
const amountMode = ref<"single" | "split">("single");
const amount = ref(-1);
const debit = ref(-1);
const credit = ref(-1);
const balance = ref(-1);
const currency = ref(-1);
const dateOrder = ref<DateOrder>("dmy");
const decimal = ref<DecimalMark>(",");
const name = ref("");
const remember = ref(true);
const error = ref<string | null>(null);
const busy = ref(false);

/** Nombre propuesto: el del archivo sin extensión ni números largos (que suelen ser el de la cuenta). */
function nameFromFile(file: string): string {
  const base = file.replace(/\.[^.]{1,5}$/, "").replace(/[_\-.]+/g, " ").replace(/\d{4,}/g, " ");
  return cleanText(base, 40) || "Mi cuenta";
}

watch(
  p,
  (v) => {
    if (!v) return;
    const s = v.suggestion;
    date.value = s.columns.date;
    description.value = s.columns.description;
    amountMode.value = s.columns.amount === null && s.columns.debit !== null ? "split" : "single";
    amount.value = s.columns.amount ?? -1;
    debit.value = s.columns.debit ?? -1;
    credit.value = s.columns.credit ?? -1;
    balance.value = s.columns.balance ?? -1;
    currency.value = s.columns.currency ?? -1;
    dateOrder.value = s.dateOrder;
    decimal.value = s.decimal;
    name.value = nameFromFile(v.fileName);
    remember.value = true;
    error.value = null;
  },
  { immediate: true },
);

const sample = computed(() => (p.value ? previewRows(p.value.table, p.value.suggestion.headerRow, 3) : []));
const show = (c: Cell | undefined) =>
  c === null || c === undefined ? "" : typeof c === "number" ? c.toLocaleString("es-ES", { useGrouping: false, maximumFractionDigits: 6 }) : String(c);
const options = computed(() =>
  (p.value?.suggestion.headers ?? []).map((h, i) => {
    const first = sample.value.map((r) => cleanText(show(r[i]), 24)).find(Boolean);
    return { value: i, label: first && first !== h ? `${h} · ${first}` : h };
  }),
);

const optional = (v: number) => (v < 0 ? null : v);
const draft = computed<ImportProfile | null>(() => {
  const v = p.value;
  if (!v) return null;
  return {
    id: v.suggestion.id,
    name: cleanText(name.value, 60),
    headerRow: v.suggestion.headerRow,
    columns: {
      date: date.value,
      description: description.value,
      amount: amountMode.value === "single" ? optional(amount.value) : null,
      debit: amountMode.value === "split" ? optional(debit.value) : null,
      credit: amountMode.value === "split" ? optional(credit.value) : null,
      balance: optional(balance.value),
      currency: optional(currency.value),
    },
    dateOrder: dateOrder.value,
    decimal: decimal.value,
    createdAt: new Date().toISOString(),
  };
});

const problem = computed<string | null>(() => {
  const d = draft.value;
  if (!d) return null;
  const c = d.columns;
  if (c.date < 0) return "Elige la columna de la fecha.";
  if (c.description < 0) return "Elige la columna del concepto.";
  if (amountMode.value === "single" && c.amount === null) return "Elige la columna del importe.";
  if (amountMode.value === "split" && (c.debit === null || c.credit === null)) return "Elige las columnas de cargos y de abonos.";
  const used = [c.date, c.description, c.amount, c.debit, c.credit, c.balance, c.currency].filter((x): x is number => x !== null);
  if (new Set(used).size !== used.length) return "Has elegido la misma columna para dos cosas.";
  if (!d.name) return "Ponle un nombre a la cuenta.";
  const key = d.name.toLocaleLowerCase("es");
  if (store.data.value.settings.importProfiles.some((x) => x.id !== d.id && x.name.toLocaleLowerCase("es") === key)) {
    return "Ya tienes otro formato guardado con ese nombre.";
  }
  if (store.data.value.transactions.some((t) => t.source !== "generic" && t.account.toLocaleLowerCase("es") === key)) {
    return "Ese nombre ya lo usa otra de tus cuentas: elige otro.";
  }
  return null;
});

// Así quedarían las primeras filas con el mapeo actual
const preview = computed(() => {
  const v = p.value;
  const d = draft.value;
  if (!v || !d || d.columns.date < 0) return null;
  const end = d.headerRow + 1 + 6;
  try {
    const r = parseWithProfile({ ...v.table, rows: v.table.rows.slice(0, end) }, { ...d, name: d.name || "x" }, d.headerRow);
    return { rows: [...r.rows].reverse().slice(0, 3), invalid: r.invalid.slice(0, 2) };
  } catch (e) {
    return { rows: [], invalid: [{ line: 0, reason: errorText(e) }] };
  }
});

async function submit() {
  const v = p.value;
  const d = draft.value;
  if (!v || !d || busy.value) return;
  if (problem.value) {
    error.value = problem.value;
    return;
  }
  busy.value = true;
  importBusy.value = true;
  error.value = null;
  try {
    showImportReport(await store.importMapped(v, d, remember.value));
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
    importBusy.value = false;
  }
}
</script>

<template>
  <Sheet :open="!!p" title="¿Qué es cada columna?" @close="close">
    <form v-if="p" class="form" data-testid="mapping-sheet" novalidate @submit.prevent="submit">
      <p class="muted">
        No conozco el formato de «{{ p.fileName || "este archivo" }}». Dime qué es cada columna; si lo recuerdas, la
        próxima vez se importará solo.
      </p>

      <div class="raw" role="region" aria-label="Primeras filas del archivo" tabindex="0" data-scroll-x>
        <table class="table small">
          <thead>
            <tr>
              <th v-for="(h, i) in p.suggestion.headers" :key="i" scope="col">{{ h }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, k) in sample" :key="k">
              <td v-for="(_, i) in p.suggestion.headers" :key="i">{{ show(r[i]) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="grid">
        <label class="field">
          <span>Fecha</span>
          <select v-model.number="date" class="select" data-testid="map-date">
            <option :value="-1" disabled>Elige una columna</option>
            <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <label class="field">
          <span>Concepto</span>
          <select v-model.number="description" class="select" data-testid="map-description">
            <option :value="-1" disabled>Elige una columna</option>
            <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <label class="field">
          <span>Cómo viene el importe</span>
          <select v-model="amountMode" class="select" data-testid="map-amount-mode">
            <option value="single">En una columna (en negativo los gastos)</option>
            <option value="split">En dos: cargos y abonos</option>
          </select>
        </label>
        <label v-if="amountMode === 'single'" class="field">
          <span>Importe</span>
          <select v-model.number="amount" class="select" data-testid="map-amount">
            <option :value="-1" disabled>Elige una columna</option>
            <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <template v-else>
          <label class="field">
            <span>Cargos (gastos)</span>
            <select v-model.number="debit" class="select" data-testid="map-debit">
              <option :value="-1" disabled>Elige una columna</option>
              <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </label>
          <label class="field">
            <span>Abonos (ingresos)</span>
            <select v-model.number="credit" class="select" data-testid="map-credit">
              <option :value="-1" disabled>Elige una columna</option>
              <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </label>
        </template>
        <label class="field">
          <span>Saldo (opcional)</span>
          <select v-model.number="balance" class="select" data-testid="map-balance">
            <option :value="-1">No tiene</option>
            <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <label class="field">
          <span>Moneda (opcional)</span>
          <select v-model.number="currency" class="select" data-testid="map-currency">
            <option :value="-1">Todo en euros</option>
            <option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <label class="field">
          <span>Fechas escritas como</span>
          <select v-model="dateOrder" class="select" data-testid="map-date-order">
            <option value="dmy">día/mes/año (31/12/2026)</option>
            <option value="mdy">mes/día/año (12/31/2026)</option>
            <option value="ymd">año-mes-día (2026-12-31)</option>
          </select>
        </label>
        <label class="field">
          <span>Decimales con</span>
          <select v-model="decimal" class="select" data-testid="map-decimal">
            <option value=",">coma (1.234,56)</option>
            <option value=".">punto (1,234.56)</option>
          </select>
        </label>
      </div>

      <section v-if="preview" class="preview" aria-live="polite" data-testid="map-preview">
        <h3 class="small">Así quedarán</h3>
        <ul class="group">
          <li v-for="t in preview.rows" :key="t.id" class="row">
            <span class="row-main">
              <span class="ellipsis">{{ t.name }}</span>
              <span class="muted xsmall">{{ dateShort(t.date) }}</span>
            </span>
            <span class="num" :class="{ pos: big(t.amount).gt(0) }">{{ fmt(toEur(big(t.amount))) }}</span>
          </li>
          <li v-for="i in preview.invalid" :key="i.line" class="row">
            <Icon name="alert" :size="18" />
            <span class="row-main muted small wrap">{{ i.line ? `Fila ${i.line}: ` : "" }}{{ i.reason }}</span>
          </li>
        </ul>
      </section>

      <label class="field">
        <span>Nombre de la cuenta</span>
        <input v-model="name" class="input" maxlength="60" autocomplete="off" data-testid="map-name" />
      </label>
      <label class="check">
        <input v-model="remember" type="checkbox" data-testid="map-remember" />
        <span>Recordar este formato: la próxima vez se importará sin preguntar</span>
      </label>

      <div v-if="error" class="notice error" role="alert">
        <Icon name="alert" :size="20" /><span>{{ error }}</span>
      </div>

      <div class="actions">
        <button class="btn primary block" type="submit" :disabled="busy" data-testid="map-submit">
          {{ busy ? "Importando…" : "Importar" }}
        </button>
        <button class="btn ghost block" type="button" :disabled="busy" @click="close">Cancelar</button>
      </div>
    </form>
  </Sheet>
</template>

<style scoped>
.form {
  display: grid;
  /* Sin minmax, un concepto largo en la vista previa ensancharía la columna (y la hoja) */
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14em), 1fr));
  gap: 12px;
}
.raw {
  overflow-x: auto;
  border: 1px solid var(--line);
  border-radius: var(--r-sm);
  max-width: 100%;
}
.raw:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
.raw table {
  min-width: 100%;
  border-collapse: collapse;
  white-space: nowrap;
}
.raw th,
.raw td {
  padding: 6px 10px;
  text-align: left;
  max-width: 16em;
  overflow: hidden;
  text-overflow: ellipsis;
}
.raw th {
  color: var(--text-2);
  font-weight: 600;
}
.preview h3 {
  margin: 0 0 6px;
  color: var(--text-2);
  font-weight: 600;
}
.ellipsis {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.actions {
  display: grid;
  gap: 8px;
}
</style>
