<script setup lang="ts">
/**
 * Buscador de mercado. Se busca al dejar de escribir (no con cada tecla), lo repetido sale de la caché y,
 * con el plan gratis, se ve cuántas peticiones quedan hoy. Lo que escribes es lo único que se envía.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { ERROR_HELP, exchangeName, listingKind } from "../core/market/labels";
import { isSmallPlan } from "../core/market/refresh";
import { DEBOUNCE_MS, MIN_QUERY, normalizeQuery } from "../core/market/search";
import { MarketError, type Listing } from "../core/market/types";
import { market } from "../market";
import { errorText } from "../ui";
import Icon from "./Icon.vue";
import Sheet from "./Sheet.vue";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; pick: [l: Listing] }>();

const text = ref("");
const results = ref<Listing[]>([]);
const status = ref<"idle" | "waiting" | "searching" | "done" | "error">("idle");
const error = ref("");
const input = ref<HTMLInputElement | null>(null);
let timer: ReturnType<typeof setTimeout> | null = null;
let ticket = 0;

const query = computed(() => normalizeQuery(text.value));
const left = computed(() => {
  const a = market.cache.value.account;
  return a && isSmallPlan(a) ? market.callsLeft() : null;
});

watch(
  () => props.open,
  async (open) => {
    if (!open) return;
    await nextTick();
    input.value?.focus();
  },
);

watch(query, (q) => {
  if (timer) clearTimeout(timer);
  const mine = ++ticket;
  if (q.length < MIN_QUERY) {
    results.value = [];
    status.value = "idle";
    return;
  }
  status.value = "waiting";
  timer = setTimeout(async () => {
    status.value = "searching";
    try {
      const r = await market.search(q);
      if (mine !== ticket) return; // ya escribiste otra cosa
      results.value = r;
      status.value = "done";
    } catch (e) {
      if (mine !== ticket) return;
      error.value = e instanceof MarketError ? (ERROR_HELP[e.kind] && e.kind !== "unavailable" && e.kind !== "no-key" ? ERROR_HELP[e.kind]! : e.message) : errorText(e);
      status.value = "error";
    }
  }, DEBOUNCE_MS);
});
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
});
</script>

<template>
  <Sheet :open="open" title="Buscar en el mercado" @close="emit('close')">
    <label class="field">
      <span class="sr-only">Acción, ETF o índice</span>
      <span class="search">
        <Icon name="search" :size="20" />
        <input
          ref="input"
          v-model="text"
          class="input"
          type="search"
          enterkeyhint="search"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          maxlength="60"
          placeholder="Apple, NVIDIA, S&P 500…"
          data-testid="market-query"
        />
      </span>
    </label>
    <p class="muted xsmall">
      Lo que escribes se envía a EODHD para buscar; nada más.
      <template v-if="left !== null"> Con tu plan te quedan {{ left }} peticiones hoy (cada búsqueda nueva gasta una).</template>
    </p>

    <p v-if="status === 'waiting' || status === 'searching'" class="muted small" role="status">Buscando…</p>
    <p v-else-if="status === 'error'" class="notice error" role="alert" data-testid="market-search-error"><span>{{ error }}</span></p>
    <p v-else-if="status === 'done' && !results.length" class="muted small" role="status">Nada con «{{ query }}». Prueba con el nombre o el símbolo.</p>

    <ul v-if="results.length" class="group" data-testid="market-results">
      <li v-for="r in results" :key="r.code">
        <button class="row" type="button" data-testid="market-result" @click="emit('pick', r)">
          <span class="row-main">
            <span class="wrap">{{ r.name }}</span>
            <span class="muted xsmall">{{ listingKind(r.type) }}, {{ r.code }} en {{ exchangeName(r.code) }}, en {{ r.currency }}</span>
          </span>
          <Icon name="chevron-right" :size="18" />
        </button>
      </li>
    </ul>
  </Sheet>
</template>

<style scoped>
.search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-left: 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  background: var(--surface);
}
.search:focus-within {
  outline: 3px solid var(--accent);
  outline-offset: 1px;
}
.search .input {
  border: 0;
  flex: 1;
  min-width: 0;
  outline: none;
  background: transparent;
}
.search svg {
  flex: none;
  color: var(--text-2);
}
p {
  margin: 0;
}
</style>
