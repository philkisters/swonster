<template>
  <section class="game-shop" aria-labelledby="shop-title">
    <div class="game-shop-heading">
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="shop.upgradePurchased" role="status">Upgrade purchased.</p>
      <div v-else class="flex justify-center items-center">
        <div>
          <img :src="spriteUrl('/sprites/ui/xp.png')" alt="XP" class="game-shop-xp-icon">
        </div>
        <div>
          Select one
        </div>
      </div>
    </div>

    <div v-if="upgrades.length" class="game-shop-upgrades" aria-label="Permanent upgrades">
      <button
        v-for="upgrade in upgrades"
        :key="upgrade.id"
        type="button"
        class="game-shop-upgrade"
        :disabled="!!error || shop.upgradePurchased || !upgrade.available || state.xp < upgrade.price"
        :aria-label="`Upgrade ${upgrade.name} for ${upgrade.price} XP`"
        @click="emit('upgrade', upgrade.id)"
      >
        <strong>{{ upgrade.name }}</strong>
        <span v-if="!shop.upgradePurchased">{{ upgrade.current }} → {{ upgrade.next }}</span>
        <span v-else>{{ upgrade.current }}</span>
        <span v-if="!upgrade.available">Unavailable</span>
        <span v-else-if="!shop.upgradePurchased">{{ upgrade.price }} XP</span>
      </button>
    </div>
    <p v-else class="game-shop-note">No upgrades available.</p>

    <div class="game-shop-lower">
      <aside class="game-shop-detail" aria-live="polite">
        <template v-if="inspectedSpell">
          <strong>{{ SPELLS[inspectedSpell].name }}</strong>
          <p>{{ getSpellDescription(inspectedSpell, state.spellUpgrades) }}</p>
        </template>
        <p v-else>Select a spell's info button for details. Buy each offer once.</p>
        <p v-if="!hasSpace">Your bank is full.</p>
      </aside>
      <section class="game-shop-spell-section" aria-labelledby="shop-spells-title">
        <h3 id="shop-spells-title">Spells</h3>
        <div class="game-shop-spells">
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
                :disabled="!!error || !hasSpace || !availableSpells.includes(spellId) || state.gold < getSpellCost(spellId, state.config?.spellCostModifier)"
                :aria-label="`Buy ${SPELLS[spellId].name} for ${getSpellCost(spellId, state.config?.spellCostModifier)} gold`"
                @click="emit('buy', index)"
                @focus="inspectedSpell = spellId"
                @pointerenter="inspectedSpell = spellId"
              >
                <img :src="spriteUrl(getSpellSprite(spellId))" alt="">
                <strong>{{ SPELLS[spellId].name }}</strong>
                <span v-if="availableSpells.includes(spellId)">{{ getSpellCost(spellId, state.config?.spellCostModifier) }} gold</span>
                <span v-else>Unavailable</span>
              </button>
            </template>
            <span v-else class="game-shop-sold">Sold</span>
          </article>
        </div>
        <p v-if="!shop.spells.length" class="game-shop-note">No spells available.</p>
      </section>
    </div>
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
}>()

const spriteUrl = useSpriteUrl()
const inspectedSpell = ref<SpellId | null>(null)
const hasSpace = computed(() => props.state.spellSlots.includes(null))
const availableSpells = computed(() => props.state.config?.availableSpells ?? DEFAULT_GAME_CONFIG.availableSpells)
const upgrades = computed(() => props.shop.upgrades.map((id) => {
  const definition = SPELL_UPGRADE_DEFINITIONS[id]
  const level = definition.level(props.state.spellUpgrades)
  return {
    id,
    name: definition.name,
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
  grid-template-rows: auto auto minmax(0, 1fr);
  gap: 0.4rem;
  padding: clamp(0.55rem, 2vw, 1rem);
  overflow: auto;
  border: 1px solid var(--ui-border-accented);
  border-radius: 1.5rem;
  background: var(--ui-bg);
  color: var(--ui-text);
  container-type: inline-size;
  inset: 0;
}

.game-shop h2, .game-shop h3, .game-shop p {
  margin: 0;
}

.game-shop h2, .game-shop h3 {
  color: var(--ui-text-highlighted);
  font-weight: 850;
}

.game-shop h2 { font-size: 1rem; }
.game-shop h3 { font-size: 0.8rem; }
.game-shop p, .game-shop-note { font-size: clamp(0.65rem, 2.4cqi, 0.8rem); }

.game-shop-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-around;
  font-size: 1.5rem;
  gap: 0.4rem;
}

.game-shop-xp-icon {
  width: 1.5rem;
  height: 1.5rem;
  object-fit: contain;
}

.game-shop-upgrades {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.4rem;
}

.game-shop-upgrade, .game-shop-buy {
  display: flex;
  width: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.1rem;
  padding: 0.3rem;
  border: 1px solid var(--ui-border-accented);
  border-radius: 0.6rem;
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
  font-size: clamp(0.6rem, 2.3cqi, 0.78rem);
  line-height: 1.15;
  text-align: center;
  cursor: pointer;
}

.game-shop-upgrade:disabled, .game-shop-buy:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.game-shop-lower {
  display: grid;
  min-height: 0;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
  gap: 0.4rem;
}

.game-shop-detail {
  overflow: auto;
  color: var(--ui-text-muted);
  font-size: clamp(0.65rem, 2.4cqi, 0.8rem);
}

.game-shop-detail strong {
  color: var(--ui-text-highlighted);
}

.game-shop-spell-section {
  display: grid;
  min-height: 0;
  grid-template-rows: auto minmax(0, 1fr) auto;
  gap: 0.25rem;
}

.game-shop-spells {
  display: grid;
  min-height: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 0.3rem;
}

.game-shop-spell {
  position: relative;
  min-height: 0;
}

.game-shop-buy {
  height: 100%;
}

.game-shop-buy img {
  min-height: 0;
  max-height: 45%;
  width: auto;
  aspect-ratio: 1;
  object-fit: contain;
}

.game-shop-info {
  position: absolute;
  z-index: 1;
  top: 0.15rem;
  right: 0.15rem;
  width: 1.3rem;
  height: 1.3rem;
  border: 1px solid var(--ui-border-accented);
  border-radius: 50%;
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
  font-size: 0.75rem;
  font-weight: 800;
  cursor: pointer;
}

.game-shop-sold {
  display: grid;
  height: 100%;
  place-items: center;
  border: 1px dashed var(--ui-border);
  border-radius: 0.6rem;
  color: var(--ui-text-muted);
  font-size: 0.75rem;
}

@media (max-width: 480px) {
  .game-shop { border-radius: 1rem; }
}
</style>
