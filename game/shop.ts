import { DEFAULT_GAME_CONFIG, FIRST_SHOP_TURN, SHOP_INTERVAL } from './config'
import { nextSeed } from './rng'
import { SPELL_UPGRADE_DEFINITIONS, UPGRADE_IDS } from './spellUpgrades'
import type { UpgradeId } from './spellUpgrades'
import { getSpellCost } from './spells'
import type { GameState, ShopState, SpellId } from './types'

interface ShopResult {
  state: GameState
  valid: boolean
}

export function getNextShopTurn(state: Pick<GameState, 'lastShopTurn' | 'config'>): number {
  return state.lastShopTurn == null
    ? FIRST_SHOP_TURN
    : state.lastShopTurn + ((state.config ?? DEFAULT_GAME_CONFIG).shopInterval ?? SHOP_INTERVAL)
}

function drawOffers<T>(
  pool: readonly T[],
  count: number,
  seed: number,
  weight: (offer: T) => number = () => 1
): { offers: T[], seed: number } {
  const available = [...pool]
  const offers: T[] = []
  while (offers.length < count && available.length > 0) {
    seed = nextSeed(seed)
    const totalWeight = available.reduce((total, offer) => total + weight(offer), 0)
    let remaining = seed / 0x100000000 * totalWeight
    const index = available.findIndex((offer) => {
      remaining -= weight(offer)
      return remaining < 0
    })
    if (index < 0) throw new Error('Could not draw a weighted shop offer')
    const [offer] = available.splice(index, 1)
    if (offer === undefined) throw new Error('Could not draw a shop offer')
    offers.push(offer)
  }
  return { offers, seed }
}

function drawUpgradeOffers(
  eligible: readonly UpgradeId[],
  count: number,
  seed: number,
  weight: (spellId: SpellId) => number
): { offers: UpgradeId[], seed: number } {
  const remaining = [...eligible]
  const offers: UpgradeId[] = []
  const selectedSpells = new Set<SpellId>()
  while (offers.length < count && remaining.length > 0) {
    const spells = [...new Set(remaining.map(id => SPELL_UPGRADE_DEFINITIONS[id].spellId))]
    const differentSpells = spells.filter(id => !selectedSpells.has(id))
    const spellDraw = drawOffers(differentSpells.length ? differentSpells : spells, 1, seed, weight)
    const spellId = spellDraw.offers[0]
    if (!spellId) throw new Error('Could not draw a spell for a shop upgrade')
    const upgradeDraw = drawOffers(remaining.filter(id => SPELL_UPGRADE_DEFINITIONS[id].spellId === spellId), 1, spellDraw.seed)
    const upgradeId = upgradeDraw.offers[0]
    if (!upgradeId) throw new Error('Could not draw a shop upgrade')
    offers.push(upgradeId)
    selectedSpells.add(spellId)
    remaining.splice(remaining.indexOf(upgradeId), 1)
    seed = upgradeDraw.seed
  }
  return { offers, seed }
}

function recordSpellPurchase(state: GameState, spellId: SpellId): GameState['spellOfferPurchases'] {
  return { ...state.spellOfferPurchases, [spellId]: (state.spellOfferPurchases?.[spellId] ?? 0) + 1 }
}

export function openScheduledShop(state: GameState): GameState {
  const config = state.config ?? DEFAULT_GAME_CONFIG
  if (state.gameOver || state.shop) return state
  if (state.turn < getNextShopTurn(state)) return state

  const eligible = UPGRADE_IDS.filter((id) => {
    const upgrade = SPELL_UPGRADE_DEFINITIONS[id]
    return config.availableSpells.includes(upgrade.spellId)
      && upgrade.level(state.spellUpgrades) < upgrade.maxLevel
  })
  const weight = (spellId: SpellId) => 1 + (state.spellOfferPurchases?.[spellId] ?? 0)
  const upgrades = drawUpgradeOffers(eligible, 2, state.spellRngSeed, weight)
  const spells = drawOffers(config.availableSpells, 4, upgrades.seed, weight)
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
      spellOfferPurchases: recordSpellPurchase(state, upgrade.spellId),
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
      spellOfferPurchases: recordSpellPurchase(state, spellId),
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
