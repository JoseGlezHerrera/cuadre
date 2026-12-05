<script setup lang="ts">
/**
 * Cartera → Planes de inversión: cada plan con su próxima compra, las que esperan precio (para ponerlo a mano
 * si no hay cotización de ese día) y las estimadas que no casaron con tu CSV (para que decidas).
 */
import { computed, reactive, ref } from "vue";
import { deviceIsoDate } from "../core/market/dates";
import { dayName } from "../core/market/labels";
import { DECIMAL_RE, big, cashDelta, toEur } from "../core/money";
import { disputeCandidates, isActive, isPaused, nextRun, runTxId, type InvestmentPlan, type PlanRun } from "../core/plans/plans";
import { market } from "../market";
import { plans } from "../plans";
import { store } from "../store";
import { confirmDialog, errorText, fmt, notify, shares } from "../ui";
import Icon from "./Icon.vue";
import PlanSheet from "./PlanSheet.vue";

const today = computed(() => deviceIsoDate(market.now.value));
const visible = computed(() => store.data.value.plans.filter((p) => !p.deletedAt || p.disputed.length));
const pendingOf = (p: InvestmentPlan) => plans.pending.value.filter((r) => r.planId === p.id);
const txById = computed(() => new Map(store.data.value.transactions.map((t) => [t.id, t])));
const disputesOf = (p: InvestmentPlan) =>
  p.disputed
    .map((key) => ({ key, tx: txById.value.get(runTxId(p.id, key)), candidates: disputeCandidates(store.data.value, p.id, key) }))
    .filter((d) => d.tx);
const hasAssets = computed(() => store.data.value.transactions.some((t) => t.symbol));

const sheetOpen = ref(false);
const editing = ref<InvestmentPlan | null>(null);
const busy = ref(false);
function openNew() {
  editing.value = null;
  sheetOpen.value = true;
}
function openEdit(p: InvestmentPlan) {
  editing.value = p;
  sheetOpen.value = true;
}

async function run(fn: () => Promise<unknown>, ok?: string) {
  if (busy.value) return;
  busy.value = true;
  try {
    await fn();
    if (ok) notify(ok);
    void plans.process();
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
}
const pause = (p: InvestmentPlan) => run(() => store.pausePlan(p.id), "Plan en pausa: no se apuntarán más compras hasta que lo reanudes");
const resume = (p: InvestmentPlan) => run(() => store.resumePlan(p.id), "Plan reanudado desde hoy");
async function remove(p: InvestmentPlan) {
  const ok = await confirmDialog({
    title: "Borrar el plan",
    body: `No se apuntarán más compras de ${p.name}. Las ya apuntadas se quedan y se cuadrarán con tu CSV.`,
    confirm: "Borrar plan",
    danger: true,
  });
  if (ok) await run(() => store.deletePlan(p.id), "Plan borrado");
}

const prices = reactive<Record<string, string>>({});
async function savePrice(r: PlanRun) {
  const k = runTxId(r.planId, r.key);
  const v = (prices[k] ?? "").trim().replace(",", ".");
  if (!DECIMAL_RE.test(v) || !big(v).gt(0)) {
    notify("Escribe el precio por acción en euros, por ejemplo 98,45", { kind: "error" });
    return;
  }
  await run(async () => {
    await plans.setManualPrice(r, v);
    delete prices[k];
  }, "Compra apuntada con tu precio");
}
const decide = (p: InvestmentPlan, key: string, decision: "keep" | "drop" | { realTxId: string }, ok: string) =>
  run(() => store.resolvePlanDispute(p.id, key, decision), ok);
const money = (amount: string | null) => fmt(toEur(big(amount).abs()));
</script>

<template>
  <section v-if="hasAssets || visible.length" class="section" aria-labelledby="plans-title" data-testid="plans">
    <div class="section-head">
      <h2 id="plans-title">Planes de inversión</h2>
      <button class="btn tonal small" type="button" :disabled="!hasAssets" data-testid="plan-new" @click="openNew">
        <Icon name="plus" :size="18" /> Nuevo plan
      </button>
    </div>
    <p v-if="!visible.length" class="panel muted small">
      «50 € al mes en tu ETF, el día 2»: lo configuras una vez y Cuadre apunta cada compra solo, aunque no abras la app
      ese día. Cuando importes el CSV de tu bróker, la compra real sustituye a la estimada.
    </p>

    <article v-for="p in visible" :key="p.id" class="panel plan" data-testid="plan">
      <header class="plan-head">
        <div class="row-main">
          <h3 class="wrap">{{ p.name }}</h3>
          <span class="muted xsmall">{{ p.isin }}</span>
        </div>
        <span class="state" :class="{ paused: isPaused(p), deleted: !!p.deletedAt }">
          {{ p.deletedAt ? "Borrado" : isActive(p) ? "Activo" : "En pausa" }}
        </span>
      </header>
      <p class="plan-rule">
        <strong>{{ fmt(Number(p.amount)) }}</strong> el día {{ p.day }} de cada mes
      </p>
      <p v-if="nextRun(p, today)" class="muted small" data-testid="plan-next">Próxima compra: {{ dayName(nextRun(p, today)!) }}</p>

      <ul v-if="pendingOf(p).length" class="items">
        <li v-for="r in pendingOf(p)" :key="r.key" class="item" data-testid="plan-pending">
          <p class="small">
            <Icon name="info" :size="16" />
            <span>
              Compra del {{ dayName(r.date) }} ({{ fmt(Number(r.amount)) }}): falta el precio de ese día.
              {{ market.enabled.value ? "Se volverá a intentar." : "Con las cotizaciones en línea se calcula sola." }}
            </span>
          </p>
          <form class="price-form" @submit.prevent="savePrice(r)">
            <input
              v-model="prices[runTxId(r.planId, r.key)]"
              class="input num"
              inputmode="decimal"
              autocomplete="off"
              placeholder="Precio por acción"
              :aria-label="`Precio por acción el ${dayName(r.date)}`"
              data-testid="plan-pending-price"
            />
            <button class="btn tonal small" type="submit" :disabled="busy">Apuntar</button>
          </form>
        </li>
      </ul>

      <ul v-if="disputesOf(p).length" class="items">
        <li v-for="d in disputesOf(p)" :key="d.key" class="item disputed" data-testid="plan-disputed">
          <p class="small">
            <Icon name="alert" :size="16" />
            <span>
              La compra estimada del {{ dayName(d.tx!.date) }} ({{ money(d.tx!.amount) }}, {{ shares(d.tx!.shares ?? "0") }} acc.)
              no aparece en tu CSV. ¿Qué hacemos?
            </span>
          </p>
          <div class="actions">
            <button
              v-for="c in d.candidates"
              :key="c.id"
              class="btn tonal small"
              type="button"
              :disabled="busy"
              @click="decide(p, d.key, { realTxId: c.id }, 'Cuadrada con la compra real')"
            >
              Es la del {{ dayName(c.date) }} ({{ fmt(toEur(cashDelta(c).abs())) }})
            </button>
            <button class="btn small" type="button" :disabled="busy" data-testid="plan-keep" @click="decide(p, d.key, 'keep', 'Se queda la estimada')">
              Mantener
            </button>
            <button class="btn ghost small" type="button" :disabled="busy" data-testid="plan-drop" @click="decide(p, d.key, 'drop', 'Compra estimada quitada')">
              No se hizo: quitarla
            </button>
          </div>
        </li>
      </ul>

      <div v-if="!p.deletedAt" class="actions">
        <button class="btn small" type="button" :disabled="busy" :data-testid="`plan-edit-${p.id}`" @click="openEdit(p)">Editar</button>
        <button v-if="isActive(p)" class="btn small" type="button" :disabled="busy" data-testid="plan-pause" @click="pause(p)">Pausar</button>
        <button v-else class="btn small" type="button" :disabled="busy" data-testid="plan-resume" @click="resume(p)">Reanudar</button>
        <button class="btn ghost small danger-text" type="button" :disabled="busy" data-testid="plan-delete" @click="remove(p)">Borrar</button>
      </div>
    </article>

    <p v-if="visible.length" class="muted xsmall pad">
      Cada compra se apunta como «estimada» con el precio de ese día. Al importar el CSV de tu bróker se sustituye por la
      real; si alguna no casa, te lo enseñamos aquí para que decidas.
    </p>

    <PlanSheet :open="sheetOpen" :plan="editing" @close="sheetOpen = false" />
  </section>
</template>

<style scoped>
.plan {
  display: grid;
  gap: 10px;
}
.plan p {
  margin: 0;
}
.plan-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.plan-head h3 {
  font-size: var(--fs-md);
}
.state {
  flex: none;
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--primary-soft);
  font-size: var(--fs-xs);
  font-weight: 600;
}
.state.paused {
  background: var(--warn-soft);
}
.state.deleted {
  background: var(--surface-2);
}
.items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.item {
  display: grid;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--r-sm);
  background: var(--primary-soft);
}
.item.disputed {
  background: var(--warn-soft);
}
.item p {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.item p svg {
  flex: none;
  margin-top: 2px;
}
.item.disputed p svg {
  color: var(--warn);
}
.price-form {
  display: flex;
  gap: 8px;
}
.price-form .input {
  flex: 1;
  min-width: 0;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.danger-text {
  color: var(--neg);
}
.pad {
  padding: 0 4px;
}
</style>
