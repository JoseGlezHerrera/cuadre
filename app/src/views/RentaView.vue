<script setup lang="ts">
import { computed } from "vue";
import Icon from "../components/Icon.vue";
import Money from "../components/Money.vue";
import { taxReport, yearsAvailable } from "../core/reports";
import { store } from "../store";
import { fmt, pct, ui } from "../ui";

const years = computed(() => yearsAvailable(store.data.value.transactions));
const report = computed(() => taxReport(store.data.value.transactions, ui.year));
const hasAnything = computed(
  () => report.value.interest || report.value.dividends || report.value.sales.length || report.value.blockedLosses,
);
</script>

<template>
  <div class="renta">
    <div class="years" data-scroll-x role="group" aria-label="Ejercicio">
      <button
        v-for="y in years"
        :key="y"
        type="button"
        class="chip"
        :aria-pressed="ui.year === y"
        @click="ui.year = y"
      >
        {{ y }}
      </button>
    </div>

    <section class="summary panel" data-testid="tax-estimate" aria-labelledby="tax-title">
      <h2 id="tax-title" class="muted label">
        {{ report.toPay >= 0 ? `A pagar por el ahorro en la Renta de ${report.year}` : `A devolver por el ahorro en la Renta de ${report.year}` }}
      </h2>
      <Money class="value" :value="Math.abs(report.toPay)" big />
      <table class="table">
        <tbody>
          <tr><td>Base del ahorro</td><td><Money :value="report.base" /></td></tr>
          <tr><td>Cuota estimada</td><td><Money :value="report.tax" /></td></tr>
          <tr><td>Retenciones que ya te hicieron</td><td><Money :value="-report.withholding" /></td></tr>
        </tbody>
      </table>
      <p class="muted small">
        Tu tipo marginal del ahorro es el {{ pct(report.marginalRate, 0) }}<template v-if="report.toNextBracket != null">;
        el siguiente tramo empieza dentro de {{ fmt(report.toNextBracket) }}</template>.
        <template v-if="report.pendingLosses > 0">
          Tienes {{ fmt(report.pendingLosses) }} de pérdidas sin compensar que podrás usar los próximos cuatro años.
        </template>
      </p>
    </section>

    <p v-if="!hasAnything" class="panel muted">
      En {{ report.year }} no hay intereses, dividendos ni ventas en tus datos.
    </p>

    <section class="section" aria-labelledby="rcm-title">
      <div class="section-head"><h2 id="rcm-title">Intereses y dividendos</h2></div>
      <div class="panel">
        <table class="table">
          <tbody>
            <tr><td>Intereses (íntegros)</td><td><Money :value="report.interest" /></td></tr>
            <tr><td>Retención de los intereses</td><td><Money :value="report.interestWithholding" /></td></tr>
            <tr><td>Dividendos (íntegros)</td><td><Money :value="report.dividends" /></td></tr>
            <tr><td>Retención de los dividendos</td><td><Money :value="report.dividendsWithholding" /></td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="section" aria-labelledby="gp-title">
      <div class="section-head"><h2 id="gp-title">Ganancias y pérdidas por ventas</h2></div>
      <div class="panel">
        <table class="table">
          <tbody>
            <tr><td>Ganancias</td><td><Money :value="report.gains" tone /></td></tr>
            <tr><td>Pérdidas que puedes compensar</td><td><Money :value="report.losses ? -report.losses : 0" tone /></td></tr>
            <tr class="total"><td>Saldo</td><td><Money :value="report.net" signed tone /></td></tr>
          </tbody>
        </table>
      </div>
      <div v-if="report.blockedLosses > 0" class="notice">
        <Icon name="alert" :size="20" />
        <span>
          {{ fmt(report.blockedLosses) }} de pérdidas no se pueden compensar todavía: volviste a comprar el mismo valor
          en los dos meses de alrededor de la venta (regla de los dos meses).
        </span>
      </div>
      <ul v-if="report.sales.length" class="group">
        <li v-for="s in report.sales" :key="s.id" class="row">
          <span class="row-main">
            <span class="ellipsis">{{ s.name }}</span>
            <span class="muted xsmall">
              {{ s.date }}: vendiste por {{ fmt(s.proceeds) }}, te costó {{ fmt(s.costBasis) }}{{ s.blocked ? ". Pérdida bloqueada" : "" }}
            </span>
          </span>
          <Money :value="s.gain" signed tone />
        </li>
      </ul>
    </section>

    <div v-for="w in report.warnings" :key="w" class="notice"><Icon name="alert" :size="20" /><span>{{ w }}</span></div>

    <p class="muted xsmall pad">
      Estimación orientativa para residentes en España (territorio común) con la escala del ahorro vigente: método FIFO con
      comisiones, compensación entre intereses y ganancias con el límite del 25 % y regla de los dos meses aproximada. Se
      asume que en el CSV el importe de intereses y dividendos es el íntegro y la columna «tax» la retención. No incluye
      pérdidas de años anteriores ni la deducción por doble imposición internacional. Compruébalo siempre con tu
      borrador de la Agencia Tributaria: esto no es asesoramiento fiscal.
    </p>
  </div>
</template>

<style scoped>
.renta {
  display: grid;
  gap: 24px;
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
}
.years {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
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
}
.pad {
  padding: 0 4px;
}
</style>
