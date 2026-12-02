<script setup lang="ts">
// Misma fuente que la versión web (PRIVACY.md): lo que lees aquí es exactamente lo publicado.
import policy from "../../../PRIVACY.md?raw";
import { PRIVACY_URL } from "../config";
import Markdown from "./Markdown.vue";
import Sheet from "./Sheet.vue";

defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <Sheet :open="open" title="Política de privacidad" @close="emit('close')">
    <Markdown :source="policy" skip-title />
    <p class="small">
      También publicada en <a :href="PRIVACY_URL" target="_blank" rel="noopener noreferrer">{{ PRIVACY_URL }}</a>.
    </p>
  </Sheet>
</template>
