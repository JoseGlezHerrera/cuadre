<script setup lang="ts">
import { computed } from "vue";
import { store } from "../store";
import { dateShort, dayMonth, importReport, maskIban, ui } from "../ui";
import Icon from "./Icon.vue";
import Sheet from "./Sheet.vue";

const r = computed(() => importReport.value);
const close = () => (importReport.value = null);
const title = computed(() => {
  if (!r.value) return "";
  if (r.value.inserted === 1) return "1 movimiento nuevo";
  if (r.value.inserted) return `${r.value.inserted.toLocaleString("es-ES")} movimientos nuevos`;
  return "No había movimientos nuevos";
});
function goMovements() {
  // Al mes más reciente de lo importado: lo que acabas de traer, aunque ya hubiera meses más nuevos de otra cuenta
  const month = r.value?.to?.slice(0, 7);
  if (month && store.months.value.includes(month)) ui.month = month;
  ui.tab = "movimientos";
  close();
}
</script>

<template>
  <Sheet :open="!!r" :title="title" @close="close">
    <template v-if="r">
      <p class="muted" data-testid="import-account">
        <strong>{{ r.account }}</strong>
        <template v-if="r.from && r.to"> · movimientos del {{ dateShort(r.from) }} al {{ dateShort(r.to) }}</template>
        <span v-if="r.fileName" class="wrap"> · {{ r.fileName }}</span>
      </p>
      <ul class="group" data-testid="import-report">
        <li class="row">
          <span class="row-main">Nuevos</span><strong class="num">{{ r.inserted }}</strong>
        </li>
        <li class="row">
          <span class="row-main">Ya estaban importados</span><span class="num">{{ r.alreadyThere }}</span>
        </li>
        <li v-if="r.duplicatesInFile" class="row">
          <span class="row-main">Repetidos dentro del archivo</span><span class="num">{{ r.duplicatesInFile }}</span>
        </li>
        <li v-if="r.invalidCount" class="row">
          <span class="row-main">Filas que no se han podido leer</span><span class="num neg">{{ r.invalidCount }}</span>
        </li>
      </ul>

      <div v-if="r.planReplaced" class="notice info" data-testid="import-plans">
        <Icon name="check" :size="20" />
        <span>
          {{ r.planReplaced === 1 ? "1 compra estimada de tus planes se ha sustituido" : `${r.planReplaced} compras estimadas de tus planes se han sustituido` }}
          por la real.
        </span>
      </div>
      <div v-if="r.planDisputed" class="notice" data-testid="import-plans-disputed">
        <Icon name="alert" :size="20" />
        <span>
          {{ r.planDisputed === 1 ? "1 compra estimada de tus planes no aparece" : `${r.planDisputed} compras estimadas de tus planes no aparecen` }}
          en este archivo. Revísalo en Cartera, Planes de inversión.
        </span>
      </div>

      <div v-if="r.manualUnmatched" class="notice" data-testid="import-manual-unmatched">
        <Icon name="info" :size="20" />
        <span>
          {{ r.manualUnmatched === 1 ? "Una compra que apuntaste a mano no aparece" : `${r.manualUnmatched} compras que apuntaste a mano no aparecen` }}
          en este archivo: sigue como estimada. Si no la hiciste, quítala en Movimientos.
        </span>
      </div>

      <div v-if="r.demoRemoved" class="notice">
        <Icon name="info" :size="20" />
        <span>Se han quitado los datos de ejemplo para que no se mezclen con los tuyos.</span>
      </div>

      <details v-if="r.invalidCount" class="details">
        <summary>Ver las filas ignoradas</summary>
        <ul class="lines">
          <li v-for="i in r.invalid" :key="i.line">
            <span class="num">Línea {{ i.line }}</span>
            <span class="muted wrap">{{ i.reason }}</span>
          </li>
          <li v-if="r.invalidCount > r.invalid.length" class="muted">
            Y {{ r.invalidCount - r.invalid.length }} más.
          </li>
        </ul>
      </details>

      <template v-for="a in r.accounts" :key="a.account">
        <div v-for="g in a.gaps" :key="g.after + g.before" class="notice" data-testid="import-gap">
          <Icon name="alert" :size="20" />
          <span>
            Faltan movimientos de {{ a.account }} entre el {{ dayMonth(g.after) }} y el {{ dayMonth(g.before) }}: el saldo
            no cuadra con lo que ya tenías. Importa también ese periodo y se completará.
          </span>
        </div>
      </template>

      <div v-for="w in r.warnings" :key="w" class="notice">
        <Icon name="alert" :size="20" />
        <span>{{ w }}</span>
      </div>

      <div v-if="r.unknownTypes.length" class="notice">
        <Icon name="alert" :size="20" />
        <span>
          Hay movimientos que la app aún no sabe interpretar ({{ r.unknownTypes.join(", ") }}). Se han contado como
          gasto o ingreso según su signo: revisa su categoría en Movimientos.
        </span>
      </div>

      <div v-if="r.ownIbansAdded.length" class="notice info" data-testid="import-own-iban">
        <Icon name="info" :size="20" />
        <span>
          {{ r.ownIbansAdded.length === 1 ? "La cuenta" : "Las cuentas" }} {{ r.ownIbansAdded.map(maskIban).join(", ") }}
          {{ r.ownIbansAdded.length === 1 ? "queda marcada como tuya" : "quedan marcadas como tuyas" }}: el dinero que
          muevas entre tus cuentas no cuenta como gasto ni como ingreso.
        </span>
      </div>

      <div v-if="r.newAccount" class="notice info">
        <Icon name="info" :size="20" />
        <span>Es una cuenta nueva: en Resumen podrás revisar cuáles de las cuentas con las que haces transferencias son tuyas.</span>
      </div>

      <div v-if="r.profileSaved" class="notice info" data-testid="import-profile-saved">
        <Icon name="check" :size="20" />
        <span>Formato guardado como «{{ r.profileSaved }}»: la próxima vez se importará solo. Puedes olvidarlo en Ajustes.</span>
      </div>

      <div class="actions">
        <button v-if="r.inserted" class="btn primary" type="button" @click="goMovements">Ver movimientos</button>
        <button class="btn" type="button" @click="close">Listo</button>
      </div>
    </template>
  </Sheet>
</template>

<style scoped>
.details summary {
  cursor: pointer;
  min-height: 44px;
  display: flex;
  align-items: center;
  font-weight: 600;
}
.lines {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
  font-size: var(--fs-sm);
}
.lines li {
  display: grid;
  gap: 2px;
}
.actions {
  display: grid;
  gap: 8px;
}
</style>
