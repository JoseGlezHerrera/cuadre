<script setup lang="ts">
import { computed } from "vue";
import { parseMarkdown, type Inline } from "../core/markdown";

const props = defineProps<{ source: string; skipTitle?: boolean }>();
const blocks = computed(() => {
  const b = parseMarkdown(props.source);
  return props.skipTitle && b[0]?.type === "h1" ? b.slice(1) : b;
});
const key = (i: Inline, k: number) => `${k}-${i.t}`;
</script>

<template>
  <div class="md">
    <template v-for="(b, n) in blocks" :key="n">
      <hr v-if="b.type === 'hr'" />
      <ul v-else-if="b.type === 'ul'">
        <li v-for="(item, j) in b.items" :key="j">
          <template v-for="(i, k) in item" :key="key(i, k)">
            <strong v-if="i.t === 'b'">{{ i.v }}</strong>
            <em v-else-if="i.t === 'i'">{{ i.v }}</em>
            <a v-else-if="i.t === 'a'" :href="i.href" target="_blank" rel="noopener noreferrer">{{ i.v }}</a>
            <template v-else>{{ i.v }}</template>
          </template>
        </li>
      </ul>
      <component :is="b.type" v-else>
        <template v-for="(i, k) in b.inline" :key="key(i, k)">
          <strong v-if="i.t === 'b'">{{ i.v }}</strong>
          <em v-else-if="i.t === 'i'">{{ i.v }}</em>
          <a v-else-if="i.t === 'a'" :href="i.href" target="_blank" rel="noopener noreferrer">{{ i.v }}</a>
          <template v-else>{{ i.v }}</template>
        </template>
      </component>
    </template>
  </div>
</template>

<style scoped>
.md {
  display: grid;
  gap: 10px;
  max-width: 70ch;
}
.md :deep(h1) {
  font-size: var(--fs-xl);
}
.md :deep(h2) {
  font-size: var(--fs-md);
  margin-top: 8px;
}
.md ul {
  margin: 0;
  padding-left: 1.2em;
  display: grid;
  gap: 6px;
}
.md hr {
  width: 100%;
  border: 0;
  border-top: 1px solid var(--line);
  margin: 8px 0;
}
</style>
