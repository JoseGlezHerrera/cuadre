<script lang="ts">
// Hojas abiertas a la vez (una ficha abre otra hoja encima): el scroll de la página sigue bloqueado hasta cerrar la
// última, y la que se abre después queda encima aunque su componente se montara antes (la confirmación de App.vue)
let openSheets = 0;
let stack = 0;
</script>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { registerCloser } from "../ui";
import Icon from "./Icon.vue";

const props = defineProps<{ open: boolean; title: string }>();
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement | null>(null);
const titleId = `sheet-${useId()}`;
let unregister: (() => void) | null = null;
let lastFocus: HTMLElement | null = null;
// Estado del gesto de arrastre: declarado antes del watch inmediato que lo reinicia
const dragY = ref(0);
let startY: number | null = null;
// Por debajo del aviso (z-index 60), por encima de la hoja abierta antes
const z = ref(50);

function lockScroll(lock: boolean) {
  openSheets = Math.max(0, openSheets + (lock ? 1 : -1));
  if (lock) stack += 1;
  else if (!openSheets) stack = 0;
  document.documentElement.classList.toggle("sheet-open", openSheets > 0);
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      lastFocus = document.activeElement as HTMLElement | null;
      unregister = registerCloser(() => emit("close"));
      lockScroll(true);
      z.value = 50 + Math.min(stack, 9);
      await nextTick();
      panel.value?.focus({ preventScroll: true });
    } else {
      unregister?.();
      unregister = null;
      lockScroll(false);
      dragY.value = 0;
      lastFocus?.focus?.({ preventScroll: true });
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  unregister?.();
  if (props.open) lockScroll(false);
});

// Foco atrapado dentro de la hoja (Tab / Mayús+Tab) y Escape para cerrar
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.stopPropagation();
    emit("close");
    return;
  }
  if (e.key !== "Tab" || !panel.value) return;
  const items = [...panel.value.querySelectorAll<HTMLElement>(
    'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea,summary,[tabindex]:not([tabindex="-1"])',
  )].filter((el) => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.value)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

// Arrastrar el asa hacia abajo para cerrar (además del botón y de tocar fuera)
function onDown(e: PointerEvent) {
  startY = e.clientY;
  (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
}
function onMove(e: PointerEvent) {
  if (startY === null) return;
  dragY.value = Math.max(0, e.clientY - startY);
}
function onUp() {
  if (startY === null) return;
  startY = null;
  if (dragY.value > 90) emit("close");
  else dragY.value = 0;
}
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div v-if="open" class="scrim" :style="{ zIndex: z }" @click.self="emit('close')" @keydown="onKey">
        <section
          ref="panel"
          class="sheet"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          tabindex="-1"
          :style="dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined"
        >
          <div
            class="handle"
            aria-hidden="true"
            @pointerdown="onDown"
            @pointermove="onMove"
            @pointerup="onUp"
            @pointercancel="onUp"
          >
            <span />
          </div>
          <header class="head">
            <h2 :id="titleId">{{ title }}</h2>
            <button class="icon-btn" type="button" aria-label="Cerrar" @click="emit('close')">
              <Icon name="close" />
            </button>
          </header>
          <div class="body"><slot /></div>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.scrim {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: var(--scrim);
}
.sheet {
  width: 100%;
  max-width: 600px;
  max-height: min(92dvh, 100% - var(--safe-top) - 24px);
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--surface);
  color: var(--text);
  border-radius: var(--r-lg) var(--r-lg) 0 0;
  box-shadow: var(--shadow-sheet);
  padding: 0 20px calc(20px + var(--safe-bottom));
  outline: none;
  transition: transform var(--dur) var(--ease);
}
.handle {
  position: sticky;
  top: 0;
  display: flex;
  justify-content: center;
  padding: 10px 0 6px;
  margin: 0 -20px;
  background: var(--surface);
  touch-action: none;
  cursor: grab;
  z-index: 1;
}
.handle span {
  width: 36px;
  height: 4px;
  border-radius: 2px;
  background: var(--line);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 -8px 8px 0;
}
.head h2 {
  font-size: var(--fs-lg);
  overflow-wrap: anywhere;
}
.body {
  display: grid;
  /* Columna explícita: sin ella, la columna implícita "auto" crece hasta el contenido más ancho (una tabla)
     y arrastra todo lo demás fuera de la hoja */
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}
.sheet-enter-active,
.sheet-leave-active {
  transition: opacity var(--dur) var(--ease);
}
.sheet-enter-active .sheet,
.sheet-leave-active .sheet {
  transition: transform var(--dur) var(--ease);
}
.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}
.sheet-enter-from .sheet,
.sheet-leave-to .sheet {
  transform: translateY(48px);
}
@media (min-width: 840px) {
  .scrim {
    align-items: center;
  }
  .sheet {
    border-radius: var(--r-lg);
    max-height: 86dvh;
  }
}
</style>
