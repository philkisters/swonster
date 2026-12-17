import { describe, expect, it } from 'vitest'
import { DEFAULT_GAME_CONFIG } from '../game/config'
import { executeTurn } from '../game/engine'
import { createSpawnQueue } from '../game/spawning'
import { createSpellSlots } from '../game/spellSlots'
import { castSpell, getSpellDescription } from '../game/spells'
import { buyUpgrade, openScheduledShop } from '../game/shop'
import { persistedGameStateSchema } from '../game/stateValidation'
import type { GameState, Monster } from '../game/types'

function monster(id: string, faction: Monster['faction'], overrides: Partial<Monster> = {}): Monster {
  return { id, faction, typeId: 'dragon', tier: 1, hp: 100, maxHp: 100, atk: 8, movable: false, ...overrides }
}

function state(cells: GameState['cells']): GameState {
  return {
    width: cells.length, height: 1, cells, turn: 0, score: 0, gold: 100, xp: 0,
    spellUpgrades: {}, enemyTierUnlockTurn: null, gameOver: false,
    ...createSpawnQueue(42), ...createSpellSlots(42),
    spellSlots: ['shield', null, null, null]
  }
}

const cell = (index: number) => ({ shape: 'cell' as const, index })

describe('shield spell', () => {
  it('shields allies only and cannot be recast while active', () => {
    const initial = state([monster('ally', 'player'), monster('enemy', 'enemy'), null])
    expect(castSpell(initial, 0, [cell(1)]).valid).toBe(false)
    const result = castSpell(initial, 0, [cell(0)])
    expect(result.valid).toBe(true)
    expect(result.state.cells[0]).toMatchObject({ shieldTurns: 1, shieldReductionPercent: 25 })
    expect(initial.cells[0]?.shieldTurns).toBeUndefined()
    expect(castSpell({ ...result.state, spellSlots: ['shield'] }, 0, [cell(0)]).valid).toBe(false)
  })

  it.each([1, 2, 3, 4])('snapshots duration and reduction at level %i', (level) => {
    const initial = { ...state([monster('ally', 'player'), null]), spellUpgrades: { shield: { duration: level, reduction: level } } }
    const result = castSpell(initial, 0, [cell(0)])
    expect(result.state.cells[0]).toMatchObject({ shieldTurns: level, shieldReductionPercent: level * 25 })
    expect(getSpellDescription('shield', initial.spellUpgrades)).toContain(`${level * 25}%`)
    expect(persistedGameStateSchema.parse(result.state).cells[0]).toMatchObject({ shieldTurns: level, shieldReductionPercent: level * 25 })
  })

  it('offers independent upgrades and stops offering them at their maximum', () => {
    let initial = { ...state([monster('ally', 'player'), null]), turn: 36, config: { ...DEFAULT_GAME_CONFIG, availableSpells: ['shield'] }, xp: 1000 }
    const opened = openScheduledShop(initial)
    expect(opened.shop?.upgrades).toEqual(expect.arrayContaining(['shield.duration', 'shield.reduction']))
    opened.shop = { upgrades: ['shield.duration'], spells: [], upgradePurchased: false }
    const bought = buyUpgrade(opened, 'shield.duration')
    expect(bought.state.spellUpgrades.shield).toEqual({ duration: 2 })
    initial = { ...initial, spellUpgrades: { shield: { duration: 4, reduction: 4 } } }
    expect(openScheduledShop(initial).shop?.upgrades).toEqual([])
  })

  it('reduces active attacks and counters, reports actual damage, and rounds up', () => {
    const initial = state([
      monster('ally', 'player', { atk: 7 }),
      monster('enemy', 'enemy', { atk: 7 }),
      null
    ])
    const shielded = castSpell(initial, 0, [cell(0)]).state
    const result = executeTurn(shielded, 'right')
    expect(result.stateBeforeSpawn?.cells[0]?.hp).toBe(94)
    expect(result.events).toContainEqual({ type: 'counter', attackerId: 'enemy', targetId: 'ally', damage: 6 })

    const enemyAttacks = executeTurn(shielded, 'left')
    expect(enemyAttacks.stateBeforeSpawn?.cells[0]?.hp).toBe(94)
    expect(enemyAttacks.events).toContainEqual({ type: 'attack', attackerId: 'enemy', targetId: 'ally', damage: 6 })
  })

  it.each([[1, 6], [2, 4], [3, 2], [4, 0]])('applies reduction level %i in combat', (level, damage) => {
    const initial = {
      ...state([monster('ally', 'player'), monster('enemy', 'enemy'), null]),
      spellUpgrades: { shield: { reduction: level } }
    }
    const result = executeTurn(castSpell(initial, 0, [cell(0)]).state, 'left')
    expect(result.stateBeforeSpawn?.cells[0]?.hp).toBe(100 - damage)
  })

  it('lasts through the final valid turn, not invalid swipes, and survives save and resume', () => {
    let active = castSpell({
      ...state([monster('ally', 'player', { atk: 0 }), monster('enemy', 'enemy', { atk: 4 }), null]),
      spellUpgrades: { shield: { duration: 4, reduction: 4 } }
    }, 0, [cell(0)]).state
    active.spellUpgrades = {}
    expect(executeTurn(active, 'up').valid).toBe(false)
    for (let turn = 0; turn < 4; turn++) {
      const result = executeTurn(active, 'left')
      expect(result.valid).toBe(true)
      expect(result.events).toContainEqual({ type: 'attack', attackerId: 'enemy', targetId: 'ally', damage: 0 })
      expect(result.stateBeforeSpawn?.cells[0]?.hp).toBe(100)
      expect(result.stateBeforeSpawn?.cells[0]?.shieldTurns).toBe(turn < 3 ? 3 - turn : undefined)
      active = { ...result.stateBeforeSpawn!, ...persistedGameStateSchema.parse(result.stateBeforeSpawn) }
    }
    expect(active.cells[0]?.shieldReductionPercent).toBeUndefined()
    expect(executeTurn(active, 'left').stateBeforeSpawn?.cells[0]?.hp).toBe(96)
  })

  it('reduces fireball and freeze damage before expiry', () => {
    const initial = state([monster('ally', 'player', { frozenTurns: 1, frozenDamagePercent: 10 }), monster('enemy', 'enemy'), null])
    initial.spellUpgrades = { shield: { reduction: 2 } }
    const active = castSpell(initial, 0, [cell(0)]).state
    const burned = castSpell({ ...active, spellSlots: ['fireball'] }, 0, [cell(0)])
    expect(burned.state.cells[0]?.hp).toBe(90)
    const result = executeTurn(burned.state, 'left')
    expect(result.stateBeforeSpawn?.cells[0]?.hp).toBe(81)
    expect(result.stateBeforeSpawn?.cells[0]?.shieldTurns).toBeUndefined()
  })

  it('rejects invalid upgrade and active shield values', () => {
    const initial = state([monster('ally', 'player'), null])
    for (const shield of [{ duration: 0 }, { duration: 5 }, { reduction: 0 }, { reduction: 5 }, { reduction: 1.5 }]) {
      expect(persistedGameStateSchema.safeParse({ ...initial, spellUpgrades: { shield } }).success).toBe(false)
      expect(() => getSpellDescription('shield', { shield })).toThrow()
    }
    for (const shield of [{ shieldTurns: 1 }, { shieldReductionPercent: 25 }, { shieldTurns: 5, shieldReductionPercent: 25 }, { shieldTurns: 1, shieldReductionPercent: 26 }]) {
      expect(persistedGameStateSchema.safeParse({ ...initial, cells: [{ ...initial.cells[0], ...shield }, null] }).success).toBe(false)
    }
  })
})
