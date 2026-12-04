<template>
  <section
    class="spell-bar"
    aria-label="Spells"
  >
    <ul class="spell-slots">
      <li
        v-for="(card, slot) in cards"
        :key="slot"
        class="spell-slot"
      >
        <button
          v-if="card"
          :key="card.spellId"
          type="button"
          class="spell-card"
          :class="{
            'spell-card--active': shopSalePrices ? selectedSaleSlot === slot : targeting?.slot === slot,
            'spell-card--sale-active': shopSalePrices && selectedSaleSlot === slot,
            'spell-card--unavailable': !shopSalePrices && card.status !== 'ready'
          }"
          :disabled="disabled"
          :aria-pressed="shopSalePrices ? selectedSaleSlot === slot : targeting?.slot === slot"
          :aria-label="`${card.spell.name}, banked spell${shopSalePrices ? `, slot ${slot + 1}` : ''}`"
          @pointerdown="startPress(slot)"
          @pointerup="endPress"
          @pointerleave="endPress"
          @pointercancel="endPress"
          @pointerenter="onPointerEnter($event, slot)"
          @focus="inspectedSlot = slot"
          @contextmenu.prevent
          @click="onClick(slot, card)"
        >
          <img
            class="spell-card-sprite"
            :src="spriteUrl(getSpellSprite(card.spellId))"
            alt=""
            draggable="false"
          >
          <span class="spell-card-name">{{ card.spell.name }}</span>
        </button>
        <div
          v-if="card && shopSalePrices && selectedSaleSlot === slot && shopSalePrices[slot] != null"
          class="spell-sale-overlay"
          @pointerdown="resetSaleTimer"
          @pointermove="resetSaleTimer"
          @keydown="resetSaleTimer"
          @focusin="resetSaleTimer"
        >
          <button
            type="button"
            class="spell-sale-button"
            :disabled="disabled"
            :aria-label="`Sell ${card.spell.name} in slot ${slot + 1} for ${shopSalePrices[slot]} gold`"
            @click="sellSpell(slot)"
          >
            <span>Sell for {{ shopSalePrices[slot] }}</span>
            <img :src="spriteUrl('/sprites/ui/gold.png')" alt="">
          </button>
        </div>
      </li>
    </ul>

    <div
      class="spell-detail"
      :class="{ 'spell-detail--targeting': targeting }"
      aria-live="polite"
    >
      <template v-if="shownCard">
        <div class="spell-detail-main">
          <img
            class="spell-detail-sprite"
            :src="spriteUrl(getSpellSprite(shownCard.spellId))"
            alt=""
            draggable="false"
          >
          <div class="spell-detail-text">
            <p class="spell-detail-title">
              {{ shownCard.spell.name }}
            </p>
            <p class="spell-detail-description">
              {{ shownCard.description }}
            </p>
          </div>
          <button
            v-if="targeting?.canConfirm"
            type="button"
            class="spell-detail-confirm"
            :disabled="disabled"
            @click="emit('confirm')"
          >
            Cast
          </button>
          <button
            v-if="targeting"
            type="button"
            class="spell-detail-cancel"
            @click="emit('cancel')"
          >
            Cancel
          </button>
        </div>
        <p
          v-if="targeting"
          class="spell-detail-prompt"
        >
          <UIcon
            name="lucide:crosshair"
            class="spell-detail-prompt-icon"
            aria-hidden="true"
          />
          <span>{{ targeting.prompt }}</span>
          <span
            v-if="targeting.stepCount > 1"
            class="spell-detail-step"
          >{{ targeting.step }}/{{ targeting.stepCount }}</span>
        </p>
        <p
          v-else
          class="spell-detail-note"
        >
          {{ shopSalePrices ? 'Select a spell to sell it in the shop.' : STATUS_NOTES[shownCard.status] }}
        </p>
      </template>
      <p
        v-else
        class="spell-detail-hint"
      >{{ shopSalePrices ? 'Select a banked spell to inspect or sell it.' : '' }}</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { getSpellSprite } from '~~/game/spells'
import type { SpellCard, SpellTargeting } from '~/composables/useSpellCasting'

const LONG_PRESS_MS = 400
const SALE_OVERLAY_TIMEOUT_MS = 2000
const STATUS_NOTES: Record<SpellCard['status'], string> = {
  'ready': 'Tap the card to cast it.',
  'no-target': 'No valid target on the board right now.'
}

const props = defineProps<{
  cards: readonly (SpellCard | null)[]
  targeting: SpellTargeting | null
  shopSalePrices?: readonly (number | null)[]
  disabled?: boolean
}>()
const emit = defineEmits<{
  select: [slot: number]
  cancel: []
  confirm: []
  sell: [slot: number]
}>()

const spriteUrl = useSpriteUrl()
const inspectedSlot = ref<number | null>(null)
const selectedSaleSlot = ref<number | null>(null)
let pressTimer: ReturnType<typeof setTimeout> | undefined
let saleTimer: ReturnType<typeof setTimeout> | undefined
let longPressed = false

const shownCard = computed(() => {
  const slot = props.shopSalePrices ? selectedSaleSlot.value ?? inspectedSlot.value : props.targeting?.slot ?? inspectedSlot.value

  return slot === null ? null : props.cards[slot] ?? null
})

watch(() => props.targeting?.slot, (slot) => {
  if (slot === undefined) inspectedSlot.value = null
})

watch(() => !!props.shopSalePrices, () => {
  closeSaleOverlay()
  inspectedSlot.value = null
})

watch(() => props.cards, (cards, previousCards) => {
  const slot = selectedSaleSlot.value
  if (slot !== null && cards[slot]?.spellId !== previousCards[slot]?.spellId) closeSaleOverlay()
})

onBeforeUnmount(() => {
  clearTimeout(pressTimer)
  clearTimeout(saleTimer)
})

function closeSaleOverlay() {
  clearTimeout(saleTimer)
  selectedSaleSlot.value = null
}

function resetSaleTimer() {
  clearTimeout(saleTimer)
  saleTimer = setTimeout(closeSaleOverlay, SALE_OVERLAY_TIMEOUT_MS)
}

function selectSaleSlot(slot: number) {
  if (props.shopSalePrices?.[slot] == null) return
  selectedSaleSlot.value = slot
  resetSaleTimer()
}

function sellSpell(slot: number) {
  closeSaleOverlay()
  emit('sell', slot)
}

function startPress(slot: number) {
  longPressed = false
  clearTimeout(pressTimer)
  pressTimer = setTimeout(() => {
    longPressed = true
    inspectedSlot.value = slot
  }, LONG_PRESS_MS)
}

function endPress() {
  clearTimeout(pressTimer)
}

function onPointerEnter(event: PointerEvent, slot: number) {
  if (event.pointerType === 'mouse') inspectedSlot.value = slot
}

function onClick(slot: number, card: SpellCard) {
  if (longPressed) {
    longPressed = false
    return
  }

  inspectedSlot.value = slot
  if (props.shopSalePrices) {
    selectSaleSlot(slot)
    return
  }
  if (card.status === 'ready' || props.targeting?.slot === slot) emit('select', slot)
}
</script>

<style scoped>
.spell-bar {
  --spell-gap: clamp(0.35rem, 1.5vw, 0.7rem);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--spell-gap);
  container-type: inline-size;
}

.spell-slots {
  display: grid;
  grid-template-columns: repeat(v-bind('cards.length'), minmax(0, 1fr));
  gap: var(--spell-gap);
  margin: 0;
  padding: 0;
  list-style: none;
}

.spell-slot {
  position: relative;
  height: clamp(5.25rem, 22cqi, 6.75rem);
  border: 1px dashed var(--ui-border-accented);
  border-radius: 0.9rem;
}

.spell-slot:has(.spell-card) {
  border-color: transparent;
}

.spell-card {
  position: relative;
  display: flex;
  width: calc(100% + 2px);
  height: calc(100% + 2px);
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.15rem;
  margin: -1px;
  padding: 0.35rem 0.2rem 0.3rem;
  border: 1px solid var(--ui-border-accented);
  border-radius: inherit;
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
  cursor: pointer;
  animation: spell-card-draw 420ms cubic-bezier(0.2, 0.75, 0.3, 1) both;
  touch-action: manipulation;
  user-select: none;
  -webkit-touch-callout: none;
  transition:
    translate 0.15s ease,
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.spell-card:disabled {
  cursor: default;
}

.spell-card:not(:disabled):hover,
.spell-card:focus-visible {
  border-color: var(--game-target);
  outline: none;
}

.spell-card--active {
  border-color: var(--game-target);
  box-shadow: 0 0 0 0.2rem color-mix(in srgb, var(--game-target) 35%, transparent);
  translate: 0 -0.3rem;
}

.spell-card--sale-active {
  translate: none;
}

.spell-sale-overlay {
  position: absolute;
  z-index: 1;
  display: grid;
  inset: -1px;
  place-items: center;
  padding: 0.2rem;
  border-radius: inherit;
  background: rgb(0 0 0 / 75%);
}

.spell-sale-button {
  display: flex;
  max-width: 100%;
  align-items: center;
  justify-content: center;
  gap: 0.15rem;
  padding: 0.4rem 0.25rem;
  border: 1px solid var(--game-gold-text);
  border-radius: 0.6rem;
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
  font-size: clamp(0.58rem, 2.4cqi, 0.75rem);
  font-weight: 800;
  line-height: 1.2;
  cursor: pointer;
}

.spell-sale-button img {
  width: 1rem;
  height: 1rem;
  flex: 0 0 auto;
  object-fit: contain;
}

.spell-sale-button:focus-visible {
  outline: 2px solid var(--game-target);
  outline-offset: 2px;
}

.spell-sale-button:disabled {
  cursor: default;
}

.spell-card-sprite {
  min-height: 0;
  flex: 1 1 0;
  aspect-ratio: 1;
  object-fit: contain;
  pointer-events: none;
  transition:
    filter 0.2s ease,
    opacity 0.2s ease;
}

.spell-card--unavailable .spell-card-sprite {
  filter: grayscale(0.85);
  opacity: 0.5;
}

.spell-card-name {
  display: grid;
  min-height: 2.2em;
  place-items: center;
  font-size: clamp(0.58rem, 2.6cqi, 0.72rem);
  font-weight: 800;
  line-height: 1.1;
  text-align: center;
}

.spell-card--unavailable .spell-card-name {
  color: var(--ui-text-muted);
}

.spell-detail {
  display: flex;
  min-height: 6.6rem;
  flex-direction: column;
  justify-content: center;
  gap: 0.45rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--ui-border-accented);
  border-radius: 0.9rem;
  background: var(--ui-bg-elevated);
  transition: border-color 0.15s ease;
}

.spell-detail--targeting {
  border-color: var(--game-target);
}

.spell-detail-main {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.spell-detail-sprite {
  width: 2.75rem;
  height: 2.75rem;
  flex: 0 0 auto;
  object-fit: contain;
}

.spell-detail-text {
  display: grid;
  min-width: 0;
  flex: 1 1 auto;
  gap: 0.15rem;
}

.spell-detail p {
  margin: 0;
}

.spell-detail-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.9rem;
  font-weight: 800;
}

.spell-detail-description,
.spell-detail-hint,
.spell-detail-note {
  color: var(--ui-text-muted);
  font-size: 0.78rem;
  line-height: 1.35;
}

.spell-detail-hint,
.spell-detail-note {
  text-align: center;
}

.spell-detail-note,
.spell-detail-prompt {
  padding: 0.3rem 0.6rem;
  border-radius: 0.6rem;
}

.spell-detail-prompt {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  background: color-mix(in srgb, var(--game-target) 14%, transparent);
  color: var(--game-target);
  font-size: 0.85rem;
  font-weight: 800;
  line-height: 1.35;
}

.spell-detail-prompt-icon {
  flex: 0 0 auto;
  font-size: 1rem;
}

.spell-detail-step {
  flex: 0 0 auto;
  opacity: 0.65;
}

.spell-detail-cancel,
.spell-detail-confirm {
  flex: 0 0 auto;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--ui-border);
  border-radius: 0.7rem;
  background: var(--ui-bg);
  color: var(--ui-text);
  font-size: 0.85rem;
  font-weight: 750;
  cursor: pointer;
}

.spell-detail-cancel:hover,
.spell-detail-confirm:hover {
  border-color: var(--ui-border-accented);
}

@keyframes spell-card-draw {
  from {
    opacity: 0;
    transform: perspective(600px) rotateY(180deg);
  }

  to {
    opacity: 1;
    transform: perspective(600px) rotateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spell-card {
    animation-duration: 1ms;
    transition: none;
  }
}
</style>
