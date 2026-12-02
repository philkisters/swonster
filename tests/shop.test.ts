import { describe, expect, it } from 'vitest'
import { DEFAULT_GAME_CONFIG } from '../game/config'
import { executeTurn } from '../game/engine'
import { createInitialState } from '../game/initialState'
import { buyShopSpell, buyUpgrade, getUpgradePrice, leaveShop, openScheduledShop, sellBankSpell } from '../game/shop'
import { SPELL_UPGRADE_DEFINITIONS, UPGRADE_IDS } from '../game/spellUpgrades'
import { castSpell, getSpellDescription } from '../game/spells'
import { persistedGameStateSchema } from '../game/stateValidation'
import type { UpgradeId } from '../game/spellUpgrades'
import type { GameState, SpellId } from '../game/types'

function inShop(state = createInitialState(42)): GameState {
  return openScheduledShop({ ...state, turn: 10, gold: 1000, xp: 1000 })
}

describe('shop visits', () => {
  it('starts with an empty four-slot bank and opens after the configured valid turn', () => {
    const config = { ...DEFAULT_GAME_CONFIG, shopInterval: 1, spellRefillInterval: 1 }
    const state = createInitialState(42, config)
    expect(state.spellSlots).toEqual([null, null, null, null])
    const result = executeTurn(state, 'left')
    expect(result.valid).toBe(true)
    expect(result.state.shop).not.toBeNull()
    expect(result.state.spellSlots).toEqual([null, null, null, null])
    expect(executeTurn(result.state, 'left')).toEqual({ state: result.state, events: [], valid: false })
    expect(castSpell({ ...result.state, spellSlots: ['fireball', null, null, null] }, 0, [{ shape: 'cell', index: 0 }]).valid).toBe(false)
    expect(leaveShop(result.state).state.shop).toBeNull()
  })

  it('draws distinct configured offers deterministically and excludes maxed upgrades', () => {
    for (let seed = 0; seed < 100; seed++) {
      const state = createInitialState(seed)
      const first = inShop(state)
      expect(inShop(state)).toEqual(first)
      expect(first.shop?.upgrades).toHaveLength(2)
      expect(new Set(first.shop?.upgrades).size).toBe(2)
      expect(first.shop?.spells).toHaveLength(4)
      expect(new Set(first.shop?.spells).size).toBe(4)
    }
    const state = createInitialState(42, { ...DEFAULT_GAME_CONFIG, availableSpells: ['fireball'] })
    state.spellUpgrades = { fireball: { damage: 9 } }
    const shop = inShop(state).shop!
    expect(shop.upgrades).toEqual([])
    expect(shop.spells).toEqual(['fireball'])
    expect(inShop(createInitialState(42, { ...DEFAULT_GAME_CONFIG, availableSpells: [] })).shop)
      .toEqual({ upgrades: [], spells: [], upgradePurchased: false })
  })

  it('only opens on an interval and does not reopen a closed visit on an invalid turn', () => {
    const state = createInitialState(42)
    expect(openScheduledShop({ ...state, turn: 9 }).shop).toBeNull()
    expect(openScheduledShop({ ...state, turn: 0 }).shop).toBeNull()
    expect(openScheduledShop({ ...state, turn: 10, gameOver: true }).shop).toBeNull()
    const shop = inShop(state)
    const closed = leaveShop(shop).state
    const blocked = executeTurn({ ...closed, cells: Array(closed.cells.length).fill(null) }, 'left')
    expect(blocked.valid).toBe(false)
    expect(blocked.state.shop).toBeNull()
  })
})

describe('shop transactions', () => {
  it('purchases an offered upgrade once for XP and immediately affects banked spells', () => {
    const state = inShop()
    state.spellSlots = ['fireball', 'fireball', null, null]
    state.shop = { upgrades: ['fireball.damage', 'heal.healing'], spells: [], upgradePurchased: false }
    expect(getUpgradePrice('fireball.damage', state.spellUpgrades)).toBe(20)
    const result = buyUpgrade(state, 'fireball.damage')
    expect(result.valid).toBe(true)
    expect(result.state.xp).toBe(980)
    expect(result.state.spellSlots).toEqual(state.spellSlots)
    expect(getSpellDescription('fireball', result.state.spellUpgrades)).toContain('30%')
    expect(buyUpgrade(result.state, 'heal.healing').valid).toBe(false)
    expect(buyUpgrade(state, 'freeze.damage').valid).toBe(false)
    expect(buyUpgrade({ ...state, xp: 19 }, 'fireball.damage').valid).toBe(false)
    expect(buyUpgrade({ ...state, spellUpgrades: { fireball: { damage: 9 } } }, 'fireball.damage').valid).toBe(false)
    expect(buyUpgrade({ ...state, config: { ...DEFAULT_GAME_CONFIG, availableSpells: ['heal'] } }, 'fireball.damage').valid).toBe(false)
    const closed = leaveShop(result.state).state
    const enemy = closed.cells.find(monster => monster?.faction === 'enemy')!
    closed.cells = closed.cells.with(0, { ...enemy, hp: 100, maxHp: 100 })
    expect(castSpell(closed, 0, [{ shape: 'cell', index: 0 }]).state.cells[0]?.hp).toBe(70)
    expect(buyUpgrade(closed, 'fireball.damage').valid).toBe(false)
  })

  it.each(UPGRADE_IDS)('upgrades %s independently with an increasing XP price', (id: UpgradeId) => {
    const definition = SPELL_UPGRADE_DEFINITIONS[id]
    let state = inShop()
    for (let level = 2; level <= definition.maxLevel; level++) {
      state = { ...state, shop: { upgrades: [id], spells: [], upgradePurchased: false } }
      expect(getUpgradePrice(id, state.spellUpgrades)).toBe(level * 10)
      const result = buyUpgrade(state, id)
      expect(result.valid).toBe(true)
      state = result.state
      expect(definition.level(state.spellUpgrades)).toBe(level)
    }
    state.shop = { upgrades: [id], spells: [], upgradePurchased: false }
    expect(buyUpgrade(state, id).valid).toBe(false)
    const persisted = persistedGameStateSchema.parse(state)
    expect(persisted.spellUpgrades).toEqual(state.spellUpgrades)
  })

  it('buys unique offers once, permits bank duplicates, and sells by slot at half the configured price', () => {
    const state = inShop(createInitialState(42, { ...DEFAULT_GAME_CONFIG, spellCostModifier: 0.5 }))
    state.gold = 16
    state.spellSlots = ['heal', null, null, null]
    state.shop = { upgrades: [], spells: ['heal', 'fireball', 'rock'], upgradePurchased: false }
    const first = buyShopSpell(state, 0)
    expect(first.state.gold).toBe(8)
    expect(first.state.spellSlots).toEqual(['heal', 'heal', null, null])
    expect(buyShopSpell(first.state, 0).valid).toBe(false)
    const second = buyShopSpell(first.state, 1)
    expect(second.state.gold).toBe(5)
    const third = buyShopSpell(second.state, 2)
    expect(third.state.spellSlots).toEqual(['heal', 'heal', 'fireball', 'rock'])
    expect(buyShopSpell(third.state, 2).valid).toBe(false)
    const sold = sellBankSpell(third.state, 2)
    expect(sold.state.gold).toBe(5)
    expect(sold.state.spellSlots[2]).toBeNull()
    expect(sellBankSpell(sold.state, 2).valid).toBe(false)
    expect(sellBankSpell(leaveShop(sold.state).state, 0).valid).toBe(false)
    expect(buyShopSpell({ ...state, gold: 7 }, 0).valid).toBe(false)
    expect(buyShopSpell({ ...state, spellSlots: ['heal', 'heal', 'heal', 'heal'] }, 0).valid).toBe(false)
    expect(buyShopSpell({ ...state, config: { ...DEFAULT_GAME_CONFIG, availableSpells: ['rock'] } }, 0).valid).toBe(false)
  })

  it('preserves sold offers, purchase limits and old bank contents across save and resume', () => {
    const state = inShop()
    state.shop = { upgrades: ['heal.healing', 'freeze.damage'], spells: ['heal', 'rock'], upgradePurchased: false }
    const bought = buyShopSpell(buyUpgrade(state, 'heal.healing').state, 0).state
    const saved = persistedGameStateSchema.parse(bought)
    expect(saved.shop).toEqual({ upgrades: state.shop.upgrades, spells: [null, 'rock'], upgradePurchased: true })
    expect(buyUpgrade({ ...bought, ...saved }, 'freeze.damage').valid).toBe(false)
    expect(buyShopSpell({ ...bought, ...saved }, 0).valid).toBe(false)

    const legacySlots: (SpellId | null)[] = [null, 'heal', 'move', null, 'rock', 'freeze', 'swap']
    const { shop: _shop, ...legacy } = { ...state, spellSlots: legacySlots }
    const restored = persistedGameStateSchema.parse(legacy)
    expect(restored.shop).toBeNull()
    expect(restored.spellSlots).toEqual(['heal', 'move', 'rock', 'freeze'])
    expect(persistedGameStateSchema.parse({ ...state, spellSlots: ['heal', null, 'move', null] }).spellSlots)
      .toEqual(['heal', null, 'move', null])
  })
})
