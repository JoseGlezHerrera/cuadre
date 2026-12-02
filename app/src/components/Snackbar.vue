<script setup lang="ts">
import { dismissSnack, errorText, notify, snack } from "../ui";

async function act() {
  const a = snack.value?.action;
  if (!a) return;
  dismissSnack();
  try {
    await a.run();
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  }
}
</script>

<template>
  <div class="dock" aria-live="polite" aria-atomic="true">
    <Transition name="snack">
      <div v-if="snack" :key="snack.id" class="snack" :class="snack.kind" :role="snack.kind === 'error' ? 'alert' : 'status'">
        <span class="text">{{ snack.text }}</span>
        <button v-if="snack.action" class="action" type="button" @click="act">{{ snack.action.label }}</button>
        <button class="close" type="button" aria-label="Cerrar aviso" @click="dismissSnack">✕</button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.dock {
  position: fixed;
  left: calc(12px + var(--safe-left));
  right: calc(12px + var(--safe-right));
  bottom: calc(var(--nav-h) + 12px + var(--safe-bottom));
  z-index: 60;
  display: flex;
  justify-content: center;
  pointer-events: none;
}
.snack {
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 4px;
  width: min(560px, 100%);
  padding: 6px 6px 6px 16px;
  border-radius: var(--r-sm);
  background: var(--text);
  color: var(--bg);
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.25);
}
.snack.error {
  background: var(--neg);
  color: #fff;
}
.text {
  flex: 1;
  padding: 8px 0;
  font-size: var(--fs-sm);
}
.action,
.close {
  min-height: 44px;
  min-width: 44px;
  border: 0;
  background: transparent;
  color: inherit;
  font-weight: 700;
  border-radius: var(--r-sm);
  cursor: pointer;
}
.action {
  padding: 0 12px;
  color: var(--accent);
}
.snack.error .action {
  color: #fff;
  text-decoration: underline;
}
.close {
  opacity: 0.8;
}
.snack-enter-active,
.snack-leave-active {
  transition: transform var(--dur) var(--ease), opacity var(--dur) var(--ease);
}
.snack-enter-from,
.snack-leave-to {
  transform: translateY(16px);
  opacity: 0;
}
@media (min-width: 600px) {
  .dock {
    bottom: calc(16px + var(--safe-bottom));
    left: calc(var(--rail-w) + 16px);
  }
}
</style>
