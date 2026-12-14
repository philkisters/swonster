<template>
  <div class="game-score-result">
    <div v-if="username" class="text-xl font-semibold">{{ username }}</div>
    <div class="game-score-score">
      <img :src="`${app.baseURL}sprites/ui/score.png`" alt="" width="128" height="128">
      <span><small>High score</small><strong>{{ highScore }}</strong></span>
    </div>
    <div class="game-score-turn">
      <img :src="`${app.baseURL}sprites/ui/turn.png`" alt="" width="128" height="128">
      <span><small>Turn</small><strong>{{ turn }}</strong></span>
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{ username?: string, highScore: number, turn: number }>()
const { app } = useRuntimeConfig()
</script>

<style scoped>
.game-score-result {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.25rem;
}
.game-score-score, .game-score-turn { display: flex; align-items: center; gap: 0.6rem; }
img { width: 2rem; height: 2rem; object-fit: contain; }
span { display: grid; }
small { color: var(--ui-text-muted); font-size: 0.65rem; font-weight: 850; letter-spacing: 0.08em; text-transform: uppercase; }
strong { color: var(--ui-text-highlighted); font-size: 1.35rem; font-variant-numeric: tabular-nums; line-height: 1.2; }
.game-score-turn strong { color: var(--game-turn-text); text-align: right; }
</style>
