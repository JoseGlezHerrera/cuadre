<script setup lang="ts">
import { computed } from "vue";
import { dateShort, importReport, ui } from "../ui";
import Icon from "./Icon.vue";
import Sheet from "./Sheet.vue";

const r = computed(() => importReport.value);
const close = () => (importReport.value = null);
const title = computed(() => {
  if (!r.value) return "";
  if (r.value.inserted) return `${r.value.inserted.toLocaleString("es-ES")} movimientos nuevos`;
  return "No había movimientos nuevos";
});
function goMovements() {
  ui.tab = "movimientos";
  close();
}
</script>

<template>
  <Sheet :open="!!r" :title="title" @close="close">
    <template v-if="r">
      <p v-if="r.from && r.to" class="muted">
        {{ r.fileName || "Archivo" }}: movimientos del {{ dateShort(r.from) }} al {{ dateShort(r.to) }}.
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

      <div v-if="r.unknownTypes.length" class="notice">
        <Icon name="alert" :size="20" />
        <span>
          Hay tipos de movimiento que la app aún no reconoce ({{ r.unknownTypes.join(", ") }}). Se han importado en
          «Otros»: revisa su categoría en Movimientos.
        </span>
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
