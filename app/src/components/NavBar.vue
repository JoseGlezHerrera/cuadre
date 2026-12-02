<script setup lang="ts">
import type { IconName } from "../icons";
import { ui, type Tab } from "../ui";
import Icon from "./Icon.vue";

const ITEMS: { key: Tab; label: string; icon: IconName }[] = [
  { key: "resumen", label: "Resumen", icon: "summary" },
  { key: "movimientos", label: "Movimientos", icon: "movements" },
  { key: "cartera", label: "Cartera", icon: "portfolio" },
  { key: "renta", label: "Renta", icon: "tax" },
  { key: "ajustes", label: "Ajustes", icon: "settings" },
];
const emit = defineEmits<{ select: [tab: Tab] }>();
</script>

<template>
  <nav class="nav" aria-label="Secciones">
    <div class="brand" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke-width="2.6" stroke-linecap="round">
        <path d="M5 18V12M10 18V8M15 18V10" stroke="#fff" />
        <path d="M20 18V5" stroke="var(--accent)" />
      </svg>
    </div>
    <ul>
      <li v-for="it in ITEMS" :key="it.key">
        <button
          type="button"
          class="item"
          :aria-current="ui.tab === it.key ? 'page' : undefined"
          :data-testid="`tab-${it.key}`"
          @click="emit('select', it.key)"
        >
          <span class="pill"><Icon :name="it.icon" /></span>
          <span class="label">{{ it.label }}</span>
        </button>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
.nav {
  container: nav / inline-size;
  position: fixed;
  z-index: 20;
  left: 0;
  right: 0;
  bottom: 0;
  background: var(--nav);
  color: var(--nav-text);
  padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
}
.brand {
  display: none;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  height: var(--nav-h);
}
.item {
  width: 100%;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 0;
  /* «Movimientos» mide 5,98 em de su fuente: a 0,72 rem cabe en las barras de 360 px o más */
  font-size: 0.72rem;
  font-weight: 500;
  letter-spacing: -0.012em;
}
.pill {
  display: grid;
  place-items: center;
  width: 56px;
  height: 30px;
  border-radius: 999px;
  transition: background-color var(--dur) var(--ease), color var(--dur) var(--ease);
}
.item[aria-current="page"] {
  color: #fff;
  font-weight: 600;
}
.item[aria-current="page"] .pill {
  background: var(--accent);
  color: var(--on-accent);
}
.item:focus-visible {
  outline: none;
}
.item:focus-visible .pill {
  outline: 3px solid #fff;
  outline-offset: 2px;
}
.label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Barra inferior sin sitio para las etiquetas (pantalla muy estrecha o texto del sistema grande): solo iconos,
   como permite Material 3. Las etiquetas siguen siendo el nombre accesible de cada botón y el título de arriba
   dice en qué sección estás. El umbral va en em: escala con el tamaño de texto. */
@media (max-width: 599px) {
  @container nav (max-width: 22.3em) {
    .label {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: -1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
    }
    .pill {
      height: 36px;
    }
  }
}

/* Tablet y escritorio: raíl lateral (Material 3 navigation rail) */
@media (min-width: 600px) {
  .nav {
    top: 0;
    right: auto;
    width: calc(var(--rail-w) + var(--safe-left));
    padding: calc(16px + var(--safe-top)) 0 var(--safe-bottom) var(--safe-left);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 24px;
  }
  .brand {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    border-radius: 14px;
    background: rgb(255 255 255 / 0.1);
    color: var(--accent);
  }
  ul {
    grid-template-columns: 1fr;
    height: auto;
    gap: 12px;
    width: 100%;
  }
  .item {
    height: 64px;
  }
}
</style>
