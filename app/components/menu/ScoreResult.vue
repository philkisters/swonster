<template>
  <div class="game-score-result">
    <div class="game-score-name">{{ username }}</div>
    <div class="game-score-score">
      <img :src="`${app.baseURL}sprites/ui/score.png`" alt="" width="128" height="128">
      <strong><span class="sr-only">High score </span>{{ highScore.toLocaleString(undefined, { maximumFractionDigits: 20 }) }}</strong>
    </div>
    <div class="game-score-date">
      <template v-if="date != null"><span v-if="dateLabel" class="sr-only">{{ dateLabel }} </span>{{ formattedDate }}</template>
    </div>
    <div class="game-score-turn">
      <img :src="`${app.baseURL}sprites/ui/turn.png`" alt="" width="128" height="128">
      <strong><span class="sr-only">Turn </span>{{ turn }}</strong>
    </div>
  </div>
</template>

<script setup lang="ts">
const props = defineProps<{ username?: string, highScore: number, turn: number, date?: number | null, dateLabel?: string }>()
const { app } = useRuntimeConfig()
const formattedDate = computed(() => props.date
  ? new Intl.DateTimeFormat(undefined, { dateStyle: 'short' }).format(props.date)
  : 'Unknown date')
</script>

<style scoped>
.game-score-result {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: center;
  gap: 0.5rem 0.75rem;
}
.game-score-name { min-width: 0; overflow-wrap: anywhere; font-size: 1.25rem; font-weight: 600; }
.game-score-score, .game-score-turn { display: flex; min-width: 0; align-items: center; justify-content: flex-end; gap: 0.4rem; }
img { flex: 0 0 auto; width: 2rem; height: 2rem; object-fit: contain; }
strong { min-width: 0; overflow-wrap: anywhere; color: var(--ui-text-highlighted); font-size: 1.35rem; font-variant-numeric: tabular-nums; line-height: 1.2; text-align: right; }
.game-score-date { min-width: 0; overflow-wrap: anywhere; color: var(--ui-text-muted); font-size: 0.78rem; font-variant-numeric: tabular-nums; }
.game-score-turn img { width: 1.5rem; height: 1.5rem; }
.game-score-turn strong { color: var(--game-turn-text); font-size: 1rem; }
</style>
