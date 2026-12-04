<template>
  <section class="game-shop" aria-labelledby="shop-title">
    <header class="game-shop-heading">
      <div>
        <h2 id="shop-title">The spell shop</h2>
        <p class="sr-only" aria-live="polite">Gold {{ state.gold }}, XP {{ state.xp }}</p>
      </div>
      <span class="game-shop-heading-mark" aria-hidden="true">✦</span>
      <button ref="leaveButton" type="button" class="game-shop-leave" @click="emit('leave')">
        {{ error ? 'Return to menu' : 'Leave shop' }}
      </button>
    </header>

    <section class="game-shop-upgrade-section" aria-labelledby="shop-upgrades-title">
      <div class="game-shop-section-heading">
        <h3 id="shop-upgrades-title">Permanent upgrades</h3>
        <span>Choose one</span>
      </div>
      <p v-if="error" class="game-shop-message" role="alert">{{ error }}</p>
      <p v-else-if="shop.upgradePurchased" class="game-shop-message game-shop-message--success" role="status">Upgrade purchased!</p>
      <div v-if="upgrades.length" class="game-shop-upgrades">
        <button
          v-for="upgrade in upgrades"
          :key="upgrade.id"
          type="button"
          class="game-shop-upgrade"
          :class="{
            'game-shop-upgrade--chosen': shop.purchasedUpgrade === upgrade.id,
            'game-shop-upgrade--faded': shop.purchasedUpgrade && shop.purchasedUpgrade !== upgrade.id
          }"
          :disabled="!!error || shop.upgradePurchased || !upgrade.available || state.xp < upgrade.price"
          @click="emit('upgrade', upgrade.id)"
        >
          <img class="game-shop-upgrade-sprite" :src="spriteUrl(getSpellSprite(upgrade.spellId))" alt="">
          <span class="game-shop-upgrade-content">
            <span class="game-shop-upgrade-heading">
              <strong><span class="sr-only">Upgrade </span>{{ upgrade.name }}<span v-if="shop.purchasedUpgrade === upgrade.id" class="sr-only">, purchased</span></strong>
              <span v-if="upgrade.available && !shop.upgradePurchased" class="game-shop-price game-shop-price--xp">
                <img :src="spriteUrl('/sprites/ui/xp.png')" alt="">
                <span>{{ upgrade.price }}<span class="sr-only"> XP</span></span>
              </span>
            </span>
            <span class="game-shop-upgrade-values">
              {{ upgrade.current }}<template v-if="!shop.upgradePurchased"> <span aria-hidden="true">→</span><span class="sr-only"> to </span> <b>{{ upgrade.next }}</b></template>
            </span>
            <span v-if="!upgrade.available" class="game-shop-reason">Unavailable</span>
          </span>
          <span v-if="!shop.upgradePurchased && state.xp < upgrade.price" class="game-shop-lock">
            <span class="game-shop-lock-icon"><UIcon name="i-lucide-lock-keyhole" class="game-shop-lock-symbol" aria-hidden="true" /></span>
            <span class="sr-only">Not enough XP</span>
          </span>
        </button>
      </div>
      <p v-else class="game-shop-note">No upgrades available.</p>
    </section>

    <section class="game-shop-spell-section" aria-labelledby="shop-spells-title">
      <div class="game-shop-section-heading">
        <h3 id="shop-spells-title">Spells for sale</h3>
        <span>One of each</span>
      </div>
      <div class="game-shop-lower">
        <aside class="game-shop-detail" aria-live="polite">
          <span class="game-shop-detail-label">Spell notes</span>
          <template v-if="inspectedSpell">
            <strong>{{ SPELLS[inspectedSpell].name }}</strong>
            <p>{{ getSpellDescription(inspectedSpell, state.spellUpgrades) }}</p>
          </template>
          <p v-else>Choose a spell's info button to learn more.</p>
        </aside>
        <div class="game-shop-spells" :class="{ 'game-shop-spells--full': !hasSpace }">
          <article v-for="(spellId, index) in shop.spells" :key="index" class="game-shop-spell">
            <template v-if="spellId">
              <button
                type="button"
                class="game-shop-info"
                :aria-label="`Details about ${SPELLS[spellId].name}`"
                @click="inspectedSpell = spellId"
                @focus="inspectedSpell = spellId"
                @pointerenter="inspectedSpell = spellId"
              >i</button>
              <button
                type="button"
                class="game-shop-buy"
                :disabled="!!error || !hasSpace || !availableSpells.includes(spellId) || state.gold < getSpellCost(spellId, state.spellUpgrades, state.config?.spellCostModifier)"
                @click="emit('buy', index)"
                @focus="inspectedSpell = spellId"
                @pointerenter="inspectedSpell = spellId"
              >
                <span class="game-shop-price game-shop-price--gold">
                  <img :src="spriteUrl('/sprites/ui/gold.png')" alt="">
                  <span>{{ getSpellCost(spellId, state.spellUpgrades, state.config?.spellCostModifier) }}<span class="sr-only"> gold</span></span>
                </span>
                <img class="game-shop-spell-sprite" :src="spriteUrl(getSpellSprite(spellId))" alt="">
                <strong><span class="sr-only">Buy </span>{{ SPELLS[spellId].name }}</strong>
                <span v-if="!availableSpells.includes(spellId)" class="game-shop-reason">Unavailable</span>
                <span v-else-if="!hasSpace" class="sr-only">Bank full</span>
                <span v-if="state.gold < getSpellCost(spellId, state.spellUpgrades, state.config?.spellCostModifier)" class="game-shop-lock">
                  <span class="game-shop-lock-icon"><UIcon name="i-lucide-lock-keyhole" class="game-shop-lock-symbol" aria-hidden="true" /></span>
                  <span class="sr-only">Not enough gold</span>
                </span>
              </button>
            </template>
            <span v-else class="game-shop-sold"><span>Sold</span></span>
          </article>
          <p v-if="!hasSpace" class="game-shop-bank-warning" role="status">
            <span>Your bank is full. Sell a spell below to make room.</span>
          </p>
        </div>
      </div>
      <p v-if="!shop.spells.length" class="game-shop-note">No spells available.</p>
    </section>
  </section>
</template>

<script setup lang="ts">
import type { DeepReadonly } from 'vue'
import { DEFAULT_GAME_CONFIG } from '~~/game/config'
import { getUpgradePrice } from '~~/game/shop'
import { SPELL_UPGRADE_DEFINITIONS } from '~~/game/spellUpgrades'
import type { UpgradeId } from '~~/game/spellUpgrades'
import { getSpellCost, getSpellDescription, getSpellSprite, SPELLS } from '~~/game/spells'
import type { GameState, ShopState, SpellId } from '~~/game/types'

const props = defineProps<{
  state: DeepReadonly<GameState>
  shop: DeepReadonly<ShopState>
  error?: string
}>()
const emit = defineEmits<{
  upgrade: [id: UpgradeId]
  buy: [index: number]
  leave: []
}>()

const spriteUrl = useSpriteUrl()
const leaveButton = ref<HTMLButtonElement | null>(null)
onMounted(() => leaveButton.value?.focus({ preventScroll: true }))
const inspectedSpell = ref<SpellId | null>(null)
const hasSpace = computed(() => props.state.spellSlots.includes(null))
const availableSpells = computed(() => props.state.config?.availableSpells ?? DEFAULT_GAME_CONFIG.availableSpells)
const upgrades = computed(() => props.shop.upgrades.map((id) => {
  const definition = SPELL_UPGRADE_DEFINITIONS[id]
  const level = definition.level(props.state.spellUpgrades)
  return {
    id,
    name: definition.name,
    spellId: definition.spellId,
    current: definition.value(level),
    next: definition.value(Math.min(level + 1, definition.maxLevel)),
    price: getUpgradePrice(id, props.state.spellUpgrades),
    available: availableSpells.value.includes(definition.spellId)
  }
}))
</script>

<style scoped>
.game-shop {
  position: absolute;
  z-index: 3;
  display: grid;
  align-content: start;
  grid-template-rows: auto auto minmax(min-content, 1fr) auto;
  gap: clamp(0.45rem, 2cqi, 0.8rem);
  padding: clamp(0.65rem, 3cqi, 1.1rem);
  overflow: auto;
  border: 2px solid #a47742;
  border-radius: 1.5rem;
  background:
    radial-gradient(ellipse at 50% 0%, #604537 0%, transparent 65%),
    #29232c;
  box-shadow: inset 0 0 0 3px #352a31, inset 0 0 2rem #17151bd9;
  color: #fff1d2;
  container-type: inline-size;
  inset: 0;
}

.game-shop h2, .game-shop h3, .game-shop p {
  margin: 0;
}

.game-shop-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0.2rem 0.15rem;
  border-bottom: 1px solid #a4774280;
}

.game-shop-heading h2 {
  font-family: Georgia, serif;
  font-size: clamp(1.05rem, 5cqi, 1.6rem);
  font-weight: 700;
  line-height: 1.05;
}

.game-shop-eyebrow,
.game-shop-detail-label {
  color: #e6bd78;
  font-size: clamp(0.55rem, 2cqi, 0.65rem);
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.game-shop-heading-mark {
  color: #eec777;
  font-size: 1.5rem;
  text-shadow: 0 0 0.8rem #eab75d99;
}

.game-shop-upgrade-section,
.game-shop-spell-section {
  display: grid;
  align-content: start;
  gap: 0.3rem;
  min-width: 0;
}

.game-shop-section-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.4rem;
}

.game-shop-section-heading h3 {
  color: #f7ddb0;
  font-size: clamp(0.7rem, 2.8cqi, 0.85rem);
  font-weight: 850;
}

.game-shop-section-heading > span {
  color: #d7bc9a;
  font-size: clamp(0.6rem, 2.2cqi, 0.7rem);
}

.game-shop-message,
.game-shop-note {
  color: #f7ddb0;
  font-size: 0.72rem;
}

.game-shop-message--success {
  color: #b7e5a0;
  animation: shop-celebrate 400ms ease-out;
}

.game-shop-upgrades,
.game-shop-spells {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.4rem;
}

.game-shop-upgrade,
.game-shop-buy {
  position: relative;
  min-width: 0;
  border: 1px solid #a57a4c;
  border-radius: 0.65rem;
  background: linear-gradient(145deg, #655044, #3e3338);
  box-shadow: inset 0 1px #ffffff20, 0 2px 4px #160f1580;
  color: #fff1d2;
  cursor: pointer;
  transition: transform 150ms ease, border-color 150ms ease, box-shadow 150ms ease, opacity 150ms ease;
}

.game-shop-upgrade:not(:disabled):hover,
.game-shop-buy:not(:disabled):hover,
.game-shop-upgrade:focus-visible,
.game-shop-buy:focus-visible,
.game-shop-info:focus-visible {
  border-color: #ffe4a3;
  outline: 2px solid #ffe4a3;
  outline-offset: 2px;
  box-shadow: 0 0 0.8rem #eeb85a66;
}

.game-shop-footer {
  position: sticky;
  z-index: 2;
  bottom: 0;
  padding-top: 0.35rem;
  background: #29232c;
}

.game-shop-leave {
  padding: 0.45rem 0.7rem;
  border: 1px solid #a57a4c;
  border-radius: 0.6rem;
  background: #493731;
  color: #fff1d2;
  font-size: clamp(0.7rem, 2.5cqi, 0.8rem);
  font-weight: 800;
  cursor: pointer;
}

.game-shop-leave:hover,
.game-shop-leave:focus-visible {
  border-color: #ffe4a3;
  outline: 2px solid #ffe4a3;
  outline-offset: 2px;
}

.game-shop-upgrade:not(:disabled):hover,
.game-shop-buy:not(:disabled):hover {
  transform: translateY(-2px);
}

.game-shop-upgrade:disabled,
.game-shop-buy:disabled {
  border-color: #766457;
  background: #40383b;
  color: #e2d4bf;
  cursor: not-allowed;
}

.game-shop-upgrade--chosen:disabled {
  border-color: #ffe4a3;
  outline: 2px solid #ffe4a3;
  outline-offset: 2px;
  background: linear-gradient(145deg, #655044, #3e3338);
  box-shadow: inset 0 1px #ffffff20, 0 0 0.8rem #eeb85a66;
  color: #fff1d2;
}

.game-shop-upgrade--faded {
  opacity: 0.4;
}

.game-shop-upgrade {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 0.1rem 0.25rem;
  padding: 0.35rem;
  text-align: left;
}

.game-shop-upgrade-sprite {
  width: clamp(1.6rem, 8cqi, 2.5rem);
  flex: 0 0 auto;
  aspect-ratio: 1;
  object-fit: contain;
  filter: drop-shadow(0 0 0.35rem #eeb85a66);
}

.game-shop-upgrade-content {
  display: grid;
  min-width: 0;
  gap: 0.1rem;
  font-size: clamp(0.6rem, 2.25cqi, 0.75rem);
  line-height: 1.15;
}

.game-shop-upgrade-heading {
  display: flex;
  justify-content: space-between;
  gap: 0.25rem;
  min-width: 0;
}

.game-shop-upgrade-heading strong {
  min-width: 0;
  overflow-wrap: anywhere;
}

.game-shop-upgrade-values {
  color: #e2d1bd;
}

.game-shop-upgrade-values b {
  color: #ffe0a2;
}

.game-shop-price {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.15rem;
  width: fit-content;
  color: #ffe0a2;
  font-weight: 800;
  line-height: 1.1;
}

.game-shop-price img {
  width: 1rem;
  height: 1rem;
  object-fit: contain;
}

.game-shop-price--xp {
  max-width: 50%;
  flex-shrink: 0;
  color: #c9c4ff;
  font-size: clamp(0.6rem, 2.25cqi, 0.75rem);
}

.game-shop-price--xp,
.game-shop-price--gold {
  flex-wrap: nowrap;
  align-self: flex-start;
  text-align: left;
  overflow-wrap: anywhere;
}

.game-shop-price--gold {
  max-width: calc(100% - 1.3rem);
}

.game-shop-price--xp img,
.game-shop-price--gold img {
  flex: 0 0 auto;
}

.game-shop-reason {
  color: #f3c9b5;
  font-size: 0.62rem;
  font-weight: 700;
}

.game-shop-lock {
  position: absolute;
  display: grid;
  place-items: center;
  border-radius: inherit;
  background: #17151b99;
  pointer-events: none;
  inset: 0;
}

.game-shop-lock-icon {
  display: grid;
  width: 1.8rem;
  height: 1.8rem;
  place-items: center;
  border: 1px solid #d9b477;
  border-radius: 50%;
  background: #493731;
  color: #fff1d2;
}

.game-shop-lock-symbol {
  width: 1.1rem;
  height: 1.1rem;
}

.game-shop-lower {
  display: grid;
  min-height: 0;
  grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.4fr);
  gap: 0.4rem;
}

.game-shop-detail {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-width: 0;
  padding: 0.6rem;
  border: 1px solid #d5ab71;
  border-radius: 0.65rem;
  background: linear-gradient(140deg, #f8e6bf, #dfc390);
  box-shadow: inset 0 0 1rem #a7723d33;
  color: #493328;
  font-size: clamp(0.65rem, 2.35cqi, 0.8rem);
  line-height: 1.3;
}

.game-shop-detail-label {
  color: #82502d;
}

.game-shop-detail strong {
  color: #573523;
  font-family: Georgia, serif;
  font-size: 1.1em;
}

.game-shop-spells {
  position: relative;
}

.game-shop-spells--full {
  min-height: 3rem;
}

.game-shop-bank-warning {
  position: absolute;
  z-index: 4;
  display: grid;
  place-items: center;
  padding: 0.4rem;
  border-radius: 0.65rem;
  background: #17151b99;
  color: #fff1d2;
  font-size: clamp(0.65rem, 2.35cqi, 0.8rem);
  font-weight: 800;
  text-align: center;
  pointer-events: none;
  inset: 0;
}

.game-shop-bank-warning span {
  padding: 0.4rem;
  border: 1px solid #d9b477;
  border-radius: 0.5rem;
  background: #493731;
}

.game-shop-spell {
  position: relative;
  min-height: 0;
}

.game-shop-buy {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 5rem;
  flex-direction: column;
  align-items: center;
  justify-content: start;
  gap: 0.1rem;
  padding: 0.35rem 0.2rem;
  font-size: clamp(0.6rem, 2.25cqi, 0.75rem);
  line-height: 1.1;
  text-align: center;
}

.game-shop-spell-sprite {
  width: clamp(1.8rem, 10cqi, 3rem);
  aspect-ratio: 1;
  object-fit: contain;
  filter: drop-shadow(0 0 0.4rem #efb95988);
}

.game-shop-info {
  position: absolute;
  z-index: 3;
  top: 0.15rem;
  right: 0.15rem;
  width: 1.3rem;
  height: 1.3rem;
  border: 1px solid #d9b477;
  border-radius: 50%;
  background: #493731;
  color: #fff1d2;
  font-size: 0.75rem;
  font-weight: 800;
  cursor: pointer;
}

.game-shop-sold {
  display: grid;
  height: 100%;
  min-height: 5rem;
  place-items: center;
  border: 1px dashed #8d755f;
  border-radius: 0.65rem;
  background: #29232999;
  color: #e0b98b;
  font-size: 0.75rem;
  font-weight: 850;
}

.game-shop-sold span {
  padding: 0.2rem 0.45rem;
  border: 2px solid currentColor;
  border-radius: 0.2rem;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  transform: rotate(-10deg);
  animation: shop-stamp 300ms ease-out;
}

@keyframes shop-stamp {
  from { opacity: 0; transform: rotate(-10deg) scale(1.4); }
  to { opacity: 1; transform: rotate(-10deg) scale(1); }
}

@keyframes shop-celebrate {
  from { opacity: 0; transform: translateY(0.25rem); }
  to { opacity: 1; transform: translateY(0); }
}

@media (max-width: 480px) {
  .game-shop { border-radius: 1rem; }
}

@media (prefers-reduced-motion: reduce) {
  .game-shop-upgrade,
  .game-shop-buy { transition: none; }
  .game-shop-upgrade:not(:disabled):hover,
  .game-shop-buy:not(:disabled):hover { transform: none; }
  .game-shop-sold span,
  .game-shop-message--success { animation: none; }
}
</style>
