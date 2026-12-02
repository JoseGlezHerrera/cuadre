<script setup lang="ts">
/** Iconos propios (trazos 24×24). Decorativos por defecto: si transmiten algo, pon `label`. */
import { ICONS, type IconName } from "../icons";

const props = defineProps<{ name: IconName; size?: number; label?: string }>();
</script>


<template>
  <svg
    :width="props.size ?? 24"
    :height="props.size ?? 24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    :role="props.label ? 'img' : undefined"
    :aria-label="props.label"
    :aria-hidden="props.label ? undefined : 'true'"
    focusable="false"
  >
    <path :d="ICONS[props.name]" />
  </svg>
</template>
