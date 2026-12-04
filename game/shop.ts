import { DEFAULT_GAME_CONFIG, SHOP_INTERVAL } from './config'
import { nextSeed } from './rng'
import { SPELL_UPGRADE_DEFINITIONS, UPGRADE_IDS } from './spellUpgrades'
import type { UpgradeId } from './spellUpgrades'
import { getSpellCost } from './spells'
import type { GameState, ShopState, SpellId } from './types'

interface ShopResult {
  state: GameState
  valid: boolean
}

const FIRST_SHOP_XP = 20

function drawOffers<T>(pool: readonly T[], count: number, seed: number): { offers: T[], seed: number } {
  const available = [...pool]
  const offers: T[] = []
  while (offers.length < count && available.length > 0) {
    seed = nextSeed(seed)
    const index = Math.floor(seed / 0x100000000 * available.length)
    const [offer] = available.splice(index, 1)
    if (offer === undefined) throw new Error('Could not draw a shop offer')
    offers.push(offer)
  }
  return { offers, seed }
}

export function openScheduledShop(state: GameState): GameState {
  const config = state.config ?? DEFAULT_GAME_CONFIG
  if (state.gameOver || state.shop) return state
  const lastShopTurn = state.lastShopTurn
  if (lastShopTurn == null
    ? state.xp < FIRST_SHOP_XP
    : state.turn - lastShopTurn < (config.shopInterval ?? SHOP_INTERVAL)) return state

  const eligible = UPGRADE_IDS.filter((id) => {
    const upgrade = SPELL_UPGRADE_DEFINITIONS[id]
    return config.availableSpells.includes(upgrade.spellId)
      && upgrade.level(state.spellUpgrades) < upgrade.maxLevel
  })
  const upgrades = drawOffers(eligible, 2, state.spellRngSeed)
  const spells = drawOffers(config.availableSpells, 4, upgrades.seed)
  const shop: ShopState = { upgrades: upgrades.offers, spells: spells.offers, upgradePurchased: false }
  return { ...state, shop, lastShopTurn: state.turn, spellRngSeed: spells.seed }
}

export function getUpgradePrice(id: UpgradeId, upgrades: Readonly<GameState['spellUpgrades']>): number {
  return (SPELL_UPGRADE_DEFINITIONS[id].level(upgrades) + 1) * 10
}

export function buyUpgrade(state: GameState, id: UpgradeId): ShopResult {
  const shop = state.shop
  const upgrade = SPELL_UPGRADE_DEFINITIONS[id]
  if (!shop || state.gameOver || !upgrade || shop.upgradePurchased || !shop.upgrades.includes(id)
    || !(state.config ?? DEFAULT_GAME_CONFIG).availableSpells.includes(upgrade.spellId)) {
    return { state, valid: false }
  }
  const level = upgrade.level(state.spellUpgrades)
  const price = getUpgradePrice(id, state.spellUpgrades)
  if (level >= upgrade.maxLevel || state.xp < price) return { state, valid: false }

  return {
    valid: true,
    state: {
      ...state,
      xp: state.xp - price,
      spellUpgrades: upgrade.apply(state.spellUpgrades, level + 1),
      shop: { ...shop, upgradePurchased: true, purchasedUpgrade: id }
    }
  }
}

export function buyShopSpell(state: GameState, offer: number): ShopResult {
  const shop = state.shop
  const spellId = shop?.spells[offer]
  const slot = state.spellSlots.indexOf(null)
  if (!shop || state.gameOver || !Number.isInteger(offer) || !spellId || slot < 0
    || !(state.config ?? DEFAULT_GAME_CONFIG).availableSpells.includes(spellId)) return { state, valid: false }
  const cost = getSpellCost(spellId, state.spellUpgrades, state.config?.spellCostModifier)
  if (state.gold < cost) return { state, valid: false }
  return {
    valid: true,
    state: {
      ...state,
      gold: state.gold - cost,
      spellSlots: state.spellSlots.with(slot, spellId),
      shop: { ...shop, spells: shop.spells.with(offer, null) }
    }
  }
}

export function getSpellSalePrice(spellId: SpellId, state: Pick<GameState, 'config' | 'spellUpgrades'>): number {
  return Math.floor(getSpellCost(spellId, state.spellUpgrades, state.config?.spellCostModifier) / 2)
}

export function sellBankSpell(state: GameState, slot: number): ShopResult {
  const spellId = state.spellSlots[slot]
  if (!state.shop || state.gameOver || !Number.isInteger(slot) || !spellId) return { state, valid: false }
  return {
    valid: true,
    state: {
      ...state,
      gold: state.gold + getSpellSalePrice(spellId, state),
      spellSlots: state.spellSlots.with(slot, null)
    }
  }
}

export function leaveShop(state: GameState): ShopResult {
  if (!state.shop || state.gameOver) return { state, valid: false }
  return {
    state: {
      ...state,
      shop: null,
      lastShopTurn: state.lastShopTurn ?? state.turn,
      turn: state.turn + 1
    },
    valid: true
  }
}
