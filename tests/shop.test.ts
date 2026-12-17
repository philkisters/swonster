import { describe, expect, it } from 'vitest'
import { DEFAULT_GAME_CONFIG } from '../game/config'
import { executeTurn } from '../game/engine'
import { createInitialState } from '../game/initialState'
import { buyShopSpell, buyUpgrade, getSpellSalePrice, getUpgradePrice, leaveShop, openScheduledShop, sellBankSpell } from '../game/shop'
import { SPELL_UPGRADE_DEFINITIONS, UPGRADE_IDS } from '../game/spellUpgrades'
import { castSpell, getSpellCost, getSpellDescription, SPELLS } from '../game/spells'
import { getUpcomingTimeline } from '../game/spawning'
import { persistedGameStateSchema, spawnHistorySchema } from '../game/stateValidation'
import type { UpgradeId } from '../game/spellUpgrades'
import type { GameState, SpellId } from '../game/types'

function inShop(state = createInitialState(42)): GameState {
  return openScheduledShop({ ...state, turn: 36, gold: 1000, xp: 1000 })
}

describe('shop visits', () => {
  it('starts with an empty four-slot bank and opens on turn 36 without XP', () => {
    const config = { ...DEFAULT_GAME_CONFIG, shopInterval: 2, spellRefillInterval: 1 }
    const state = { ...createInitialState(42, config), turn: 35 }
    expect(state.spellSlots).toEqual([null, null, null, null])
    const result = executeTurn(state, 'left')
    expect(result.valid).toBe(true)
    expect(result.state.turn).toBe(36)
    expect(result.state.xp).toBe(0)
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
      expect(new Set(first.shop?.upgrades.map(id => SPELL_UPGRADE_DEFINITIONS[id].spellId)).size).toBe(2)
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

  it('uses different spell types for upgrades when possible, and falls back when only one remains', () => {
    const config = { ...DEFAULT_GAME_CONFIG, availableSpells: ['fireball', 'heal'] as SpellId[] }
    const state = createInitialState(42, config)
    for (let seed = 0; seed < 100; seed++) {
      const shop = inShop({ ...state, spellRngSeed: seed, spellOfferPurchases: { heal: 100 } }).shop!
      expect(new Set(shop.upgrades.map(id => SPELL_UPGRADE_DEFINITIONS[id].spellId)))
        .toEqual(new Set(['fireball', 'heal']))
      expect(new Set(shop.spells)).toEqual(new Set(['fireball', 'heal']))
    }

    const onlyHeal = inShop({ ...state, spellUpgrades: { fireball: { damage: 4 } } }).shop!
    expect(onlyHeal.upgrades).toHaveLength(2)
    expect(new Set(onlyHeal.upgrades).size).toBe(2)
    expect(onlyHeal.upgrades.every(id => SPELL_UPGRADE_DEFINITIONS[id].spellId === 'heal')).toBe(true)
  })

  it('weights spells equally regardless of upgrade count, then favors purchases in both draws', () => {
    const config = { ...DEFAULT_GAME_CONFIG, availableSpells: ['fireball', 'heal'] as SpellId[] }
    const base = inShop(createInitialState(42, config))
    base.shop = { upgrades: ['fireball.damage'], spells: ['fireball'], upgradePurchased: false }
    const upgraded = buyUpgrade(base, 'fireball.damage')
    const bought = buyShopSpell(upgraded.state, 0)
    expect(upgraded.valid).toBe(true)
    expect(upgraded.state.spellOfferPurchases).toEqual({ fireball: 1 })
    expect(bought.valid).toBe(true)
    expect(bought.state.spellOfferPurchases).toEqual({ fireball: 2 })

    const sample = (state: GameState) => {
      let firstUpgrade = 0
      let firstSpell = 0
      const initial = { ...state, shop: null, lastShopTurn: null }
      for (let i = 0; i < 4096; i++) {
        const shop = inShop({ ...initial, spellRngSeed: Math.imul(i, 0x9e3779b9) >>> 0 }).shop!
        if (SPELL_UPGRADE_DEFINITIONS[shop.upgrades[0]!].spellId === 'fireball') firstUpgrade++
        if (shop.spells[0] === 'fireball') firstSpell++
      }
      return { firstUpgrade: firstUpgrade / 4096, firstSpell: firstSpell / 4096 }
    }
    const equal = sample(base)
    expect(equal.firstUpgrade).toBeGreaterThan(0.47)
    expect(equal.firstUpgrade).toBeLessThan(0.53)
    expect(equal.firstSpell).toBeGreaterThan(0.47)
    expect(equal.firstSpell).toBeLessThan(0.53)
    for (const state of [upgraded.state, buyShopSpell(base, 0).state]) {
      const singlePurchase = sample(state)
      expect(singlePurchase.firstUpgrade).toBeGreaterThan(0.63)
      expect(singlePurchase.firstUpgrade).toBeLessThan(0.70)
      expect(singlePurchase.firstSpell).toBeGreaterThan(0.63)
      expect(singlePurchase.firstSpell).toBeLessThan(0.70)
    }
    const focused = sample(bought.state)
    expect(focused.firstUpgrade).toBeGreaterThan(0.72)
    expect(focused.firstUpgrade).toBeLessThan(0.78)
    expect(focused.firstSpell).toBeGreaterThan(0.72)
    expect(focused.firstSpell).toBeLessThan(0.78)
  })

  it('does not increase purchase weights for rejected transactions', () => {
    const state = inShop()
    state.shop = { upgrades: ['fireball.damage'], spells: ['fireball'], upgradePurchased: false }
    expect(buyUpgrade({ ...state, xp: 0 }, 'fireball.damage').state.spellOfferPurchases).toEqual({})
    expect(buyShopSpell({ ...state, gold: 0 }, 0).state.spellOfferPurchases).toEqual({})
  })

  it('opens on turn 36, then every 15 turns regardless of XP', () => {
    const state = { ...createInitialState(42), turn: 35, xp: 100 }
    expect(openScheduledShop(state).shop).toBeNull()
    expect(openScheduledShop({ ...state, turn: 36, gameOver: true }).shop).toBeNull()
    const shop = openScheduledShop({ ...state, turn: 36, xp: 0 })
    expect(shop.shop).not.toBeNull()
    expect(shop.lastShopTurn).toBe(36)
    const closed = leaveShop(shop).state
    expect(openScheduledShop(closed).shop).toBeNull()
    expect(openScheduledShop({ ...closed, turn: 50, xp: 0 }).shop).toBeNull()
    const next = openScheduledShop({ ...closed, turn: 51, xp: 0 })
    expect(next.shop).not.toBeNull()
    expect(next.lastShopTurn).toBe(51)
    expect(openScheduledShop({ ...leaveShop(next).state, turn: 65 }).shop).toBeNull()
    expect(openScheduledShop({ ...leaveShop(next).state, turn: 66 }).shop).not.toBeNull()
    expect(openScheduledShop({ ...state, turn: 40 }).lastShopTurn).toBe(40)
    const blocked = executeTurn({ ...closed, cells: Array(closed.cells.length).fill(null) }, 'left')
    expect(blocked.valid).toBe(false)
    expect(blocked.state.shop).toBeNull()
  })

  it('honors configured intervals and preserves the visit turn across save and resume', () => {
    const state = { ...createInitialState(42, { ...DEFAULT_GAME_CONFIG, shopInterval: 3 }), turn: 36 }
    const opened = openScheduledShop(state)
    const saved = persistedGameStateSchema.parse(leaveShop(opened).state)
    expect(saved.lastShopTurn).toBe(36)
    const resumed = { ...opened, ...saved }
    expect(openScheduledShop({ ...resumed, turn: 38 }).shop).toBeNull()
    expect(openScheduledShop({ ...resumed, turn: 39 }).shop).not.toBeNull()
    const { lastShopTurn: _lastShopTurn, ...legacyOpenShop } = opened
    const legacy = { ...opened, ...persistedGameStateSchema.parse(legacyOpenShop) }
    expect(leaveShop(legacy).state.lastShopTurn).toBe(36)
    const priorVisit = { ...saved, config: state.config, turn: 8, lastShopTurn: 7 }
    expect(openScheduledShop({ ...priorVisit, turn: 9 }).shop).toBeNull()
    expect(openScheduledShop({ ...priorVisit, turn: 10 }).shop).not.toBeNull()
  })

  it('opens after spawning at the scheduled turn, independently of combat or spell XP', () => {
    const initial = createInitialState(42)
    const player = initial.cells.find(monster => monster?.faction === 'player')!
    const enemy = initial.cells.find(monster => monster?.faction === 'enemy')!
    const cells = Array(initial.cells.length).fill(null)
    cells[0] = { ...player, atk: 100, movable: false }
    cells[1] = { ...enemy, hp: 1, movable: false }
    const state = { ...initial, cells, xp: 18, turn: 34 }

    const combat = executeTurn(state, 'right')
    expect(combat.valid).toBe(true)
    expect(combat.state).toMatchObject({ xp: 20, turn: 35, lastShopTurn: null, shop: null })
    expect(combat.events.some(event => event.type === 'spawn')).toBe(true)
    expect(combat.state.spawnQueue.slice(0, -1)).toEqual(state.spawnQueue.slice(1))
    expect(combat.state.rngSeed).not.toBe(state.rngSeed)
    const spell = castSpell({ ...state, turn: 35, spellSlots: ['fireball', null, null, null] }, 0, [{ shape: 'cell', index: 1 }])
    expect(spell.valid).toBe(true)
    expect(spell.state).toMatchObject({ xp: 20, turn: 35, lastShopTurn: null, shop: null })
    const movable = { ...spell.state, cells: spell.state.cells.with(0, { ...player, movable: true }) }
    const next = executeTurn(movable, 'right')
    expect(next.valid).toBe(true)
    expect(next.state).toMatchObject({ turn: 36, lastShopTurn: 36 })
    expect(next.state.shop).not.toBeNull()
    expect(next.events.some(event => event.type === 'spawn')).toBe(true)
    const left = leaveShop(next.state).state
    expect(left).toMatchObject({ turn: 37, shop: null, lastShopTurn: 36 })
    expect(left.cells).toEqual(next.state.cells)
    expect(left.spawnQueue).toEqual(next.state.spawnQueue)
  })

  it('shows scheduled shop turns without consuming queued monsters', () => {
    const state = createInitialState(42, { ...DEFAULT_GAME_CONFIG, shopInterval: 3 })
    expect(getUpcomingTimeline(state, 4)).toEqual(state.spawnQueue.slice(1, 5))
    expect(getUpcomingTimeline({ ...state, turn: 34 }, 5)).toEqual([
      state.spawnQueue[1], { kind: 'shop' }, state.spawnQueue[2], state.spawnQueue[3], { kind: 'shop' }
    ])
    expect(getUpcomingTimeline({ ...state, turn: 40 }, 2)).toEqual([{ kind: 'shop' }, state.spawnQueue[1]])
    const scheduled = { ...state, turn: 8, lastShopTurn: 7 }
    expect(getUpcomingTimeline(scheduled, 7)).toEqual([
      state.spawnQueue[1], { kind: 'shop' }, state.spawnQueue[2],
      state.spawnQueue[3], { kind: 'shop' }, state.spawnQueue[4], state.spawnQueue[5]
    ])
    const due = executeTurn({ ...scheduled, turn: 9 }, 'left')
    expect(due.state.shop).not.toBeNull()
    expect(due.state.turn).toBe(10)
    expect(due.events.some(event => event.type === 'spawn')).toBe(true)
    expect(due.state.spawnQueue.slice(0, -1)).toEqual(state.spawnQueue.slice(1))
    expect(getUpcomingTimeline(due.state, 3)).toEqual([
      state.spawnQueue[1], state.spawnQueue[2], { kind: 'shop' }
    ])
    expect(getUpcomingTimeline({ ...due.state, config: { ...state.config!, shopInterval: 2 } }, 3))
      .toEqual([state.spawnQueue[1], { kind: 'shop' }, state.spawnQueue[2]])
    expect(spawnHistorySchema.parse([state.spawnQueue[0], { kind: 'shop' }]))
      .toEqual([state.spawnQueue[0], { kind: 'shop' }])
  })

  it('allows one normal move between shops at the minimum interval', () => {
    const config = { ...DEFAULT_GAME_CONFIG, shopInterval: 2 }
    const opened = openScheduledShop({ ...createInitialState(42, config), turn: 36 })
    const left = leaveShop(opened).state
    expect(left.turn).toBe(37)
    expect(left.shop).toBeNull()

    const move = executeTurn(left, 'left')
    expect(move.valid).toBe(true)
    expect(move.events.filter(event => event.type === 'spawn')).toHaveLength(1)
    expect(move.state).toMatchObject({ turn: 38, lastShopTurn: 38 })
    expect(move.state.shop).not.toBeNull()
  })
})

describe('shop transactions', () => {
  it('offers backstab upgrades independently until each is maxed', () => {
    const initial = createInitialState(42, { ...DEFAULT_GAME_CONFIG, availableSpells: ['backstab'] })
    const state = inShop(initial)
    expect(state.shop?.upgrades).toEqual(expect.arrayContaining(['backstab.range', 'backstab.damage']))
    state.spellUpgrades = { backstab: { range: 3, damage: 2 } }
    state.shop = { upgrades: ['backstab.range'], spells: ['backstab'], upgradePurchased: false }
    const bought = buyUpgrade(state, 'backstab.range')
    expect(bought.state.spellUpgrades.backstab).toEqual({ range: 4, damage: 2 })
    const next = inShop({ ...bought.state, shop: null, lastShopTurn: null })
    expect(next.shop?.upgrades).toEqual(['backstab.damage'])
    expect(inShop({ ...next, shop: null, lastShopTurn: null, spellUpgrades: { backstab: { range: 4, damage: 4 } } }).shop?.upgrades).toEqual([])
  })

  it('purchases an offered upgrade once for XP and immediately affects banked spells', () => {
    const state = inShop()
    state.spellSlots = ['fireball', 'fireball', null, null]
    state.shop = { upgrades: ['fireball.damage', 'heal.healing'], spells: [], upgradePurchased: false }
    expect(getUpgradePrice('fireball.damage', state.spellUpgrades)).toBe(20)
    const result = buyUpgrade(state, 'fireball.damage')
    expect(result.valid).toBe(true)
    expect(result.state.shop?.purchasedUpgrade).toBe('fireball.damage')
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
      expect(getSpellCost(definition.spellId, state.spellUpgrades)).toBe(SPELLS[definition.spellId].cost + level - 1)
    }
    state.shop = { upgrades: [id], spells: [], upgradePurchased: false }
    expect(buyUpgrade(state, id).valid).toBe(false)
    const persisted = persistedGameStateSchema.parse(state)
    expect(persisted.spellUpgrades).toEqual(state.spellUpgrades)
  })

  it('adds one to each spell base price per upgrade across its tracks before the modifier', () => {
    const upgrades = {
      fireball: { damage: 4 },
      move: { range: 3, enemyTargeting: true },
      heal: { healing: 2, targets: 3, range: 4 }
    }
    expect(getSpellCost('fireball', upgrades)).toBe(SPELLS.fireball.cost + 3)
    expect(getSpellCost('move', upgrades)).toBe(SPELLS.move.cost + 3)
    expect(getSpellCost('heal', upgrades)).toBe(SPELLS.heal.cost + 6)
    expect(getSpellCost('swap', upgrades)).toBe(SPELLS.swap.cost)
    expect(getSpellCost('rock', upgrades)).toBe(SPELLS.rock.cost)
    expect(getSpellCost('move', upgrades, 0.5)).toBe(4)
    expect(getSpellCost('move', upgrades, 0)).toBe(0)
  })

  it('immediately uses upgraded spell prices for purchases and sales, including after saving', () => {
    const state = inShop()
    state.gold = 5
    state.spellSlots = ['fireball', null, null, null]
    state.shop = { upgrades: ['fireball.damage'], spells: ['fireball'], upgradePurchased: false }
    const upgraded = buyUpgrade(state, 'fireball.damage').state
    expect(getSpellCost('fireball', upgraded.spellUpgrades)).toBe(6)
    expect(buyShopSpell(upgraded, 0).valid).toBe(false)
    expect(getSpellSalePrice('fireball', upgraded)).toBe(3)

    const saved = persistedGameStateSchema.parse(upgraded)
    const resumed = { ...upgraded, ...saved, gold: 6 }
    const bought = buyShopSpell(resumed, 0)
    expect(bought.valid).toBe(true)
    expect(bought.state.gold).toBe(0)
    expect(sellBankSpell(bought.state, 0).state.gold).toBe(3)
  })

  it('buys unique offers once, permits bank duplicates, and sells by slot at half the configured price', () => {
    const state = inShop(createInitialState(42, { ...DEFAULT_GAME_CONFIG, spellCostModifier: 0.5 }))
    state.gold = 16
    state.spellSlots = ['heal', null, null, null]
    state.shop = { upgrades: [], spells: ['heal', 'fireball', 'rock'], upgradePurchased: false }
    const first = buyShopSpell(state, 0)
    expect(first.state.gold).toBe(13)
    expect(first.state.spellSlots).toEqual(['heal', 'heal', null, null])
    expect(buyShopSpell(first.state, 0).valid).toBe(false)
    const second = buyShopSpell(first.state, 1)
    expect(second.state.gold).toBe(10)
    const third = buyShopSpell(second.state, 2)
    expect(third.state.spellSlots).toEqual(['heal', 'heal', 'fireball', 'rock'])
    expect(buyShopSpell(third.state, 2).valid).toBe(false)
    const sold = sellBankSpell(third.state, 2)
    expect(sold.state.gold).toBe(10)
    expect(sold.state.spellSlots[2]).toBeNull()
    expect(sellBankSpell(sold.state, 2).valid).toBe(false)
    expect(sellBankSpell(leaveShop(sold.state).state, 0).valid).toBe(false)
    expect(buyShopSpell({ ...state, gold: 2 }, 0).valid).toBe(false)
    expect(buyShopSpell({ ...state, spellSlots: ['heal', 'heal', 'heal', 'heal'] }, 0).valid).toBe(false)
    expect(buyShopSpell({ ...state, config: { ...DEFAULT_GAME_CONFIG, availableSpells: ['rock'] } }, 0).valid).toBe(false)
  })

  it('preserves sold offers, purchase limits and old bank contents across save and resume', () => {
    const state = inShop()
    state.shop = { upgrades: ['heal.healing', 'freeze.damage'], spells: ['heal', 'rock'], upgradePurchased: false }
    const bought = buyShopSpell(buyUpgrade(state, 'heal.healing').state, 0).state
    const saved = persistedGameStateSchema.parse(bought)
    expect(saved.spellOfferPurchases).toEqual({ heal: 2 })
    const nextShop = { ...bought, shop: null, lastShopTurn: null }
    expect(inShop({ ...nextShop, ...saved, shop: null, lastShopTurn: null })).toEqual(inShop(nextShop))
    expect(saved.shop).toEqual({ upgrades: state.shop.upgrades, spells: [null, 'rock'], upgradePurchased: true, purchasedUpgrade: 'heal.healing' })
    expect(buyUpgrade({ ...bought, ...saved }, 'freeze.damage').valid).toBe(false)
    expect(buyShopSpell({ ...bought, ...saved }, 0).valid).toBe(false)
    const { purchasedUpgrade: _purchasedUpgrade, ...legacyShop } = saved.shop!
    expect(persistedGameStateSchema.parse({ ...bought, shop: legacyShop }).shop).toEqual(legacyShop)
    expect(persistedGameStateSchema.safeParse({ ...bought, shop: { ...saved.shop, purchasedUpgrade: 'fireball.damage' } }).success).toBe(false)
    expect(persistedGameStateSchema.safeParse({ ...bought, shop: { ...saved.shop, upgradePurchased: false } }).success).toBe(false)

    const legacySlots: (SpellId | null)[] = [null, 'heal', 'move', null, 'rock', 'freeze', 'swap']
    const { shop: _shop, ...legacy } = { ...state, spellSlots: legacySlots }
    const restored = persistedGameStateSchema.parse(legacy)
    expect(restored.shop).toBeNull()
    expect(restored.spellSlots).toEqual(['heal', 'move', 'rock', 'freeze'])
    expect(persistedGameStateSchema.parse({ ...state, spellSlots: ['heal', null, 'move', null] }).spellSlots)
      .toEqual(['heal', null, 'move', null])

    const { spellOfferPurchases: _spellOfferPurchases, ...legacyWeights } = bought
    expect(persistedGameStateSchema.parse(legacyWeights).spellOfferPurchases).toEqual({})
    expect(persistedGameStateSchema.safeParse({ ...bought, spellOfferPurchases: { heal: -1 } }).success).toBe(false)
    expect(persistedGameStateSchema.safeParse({ ...bought, spellOfferPurchases: { invalid: 1 } }).success).toBe(false)
  })
})
