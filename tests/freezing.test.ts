import { describe, expect, it } from 'vitest'
import { DEFAULT_GAME_CONFIG, getEnemyDefeatScore } from '../game/config'
import { executeTurn } from '../game/engine'
import { createSpawnQueue } from '../game/spawning'
import { createSpellSlots } from '../game/spellSlots'
import { castSpell, getSpellDescription, SPELLS } from '../game/spells'
import { persistedGameStateSchema } from '../game/stateValidation'
import type { Target } from '../game/targeting'
import type { Faction, GameState, Monster, SpellId } from '../game/types'

function createMonster(id: string, faction: Faction, overrides: Partial<Monster> = {}): Monster {
  return { id, faction, typeId: 'dragon', tier: 1, hp: 8, maxHp: 8, atk: 2, movable: true, ...overrides }
}

function createState(width: number, height: number, monsters: [number, Monster][], spellId: SpellId | null = null): GameState {
  const cells: GameState['cells'] = Array(width * height).fill(null)
  for (const [index, monster] of monsters) {
    cells[index] = monster
  }

  return {
    width,
    height,
    cells,
    turn: 0,
    score: 0,
    gold: 100,
    xp: 0,
    spellUpgrades: {},
    enemyTierUnlockTurn: null,
    gameOver: false,
    ...createSpawnQueue(42),
    ...createSpellSlots(42),
    spellSlots: [spellId, null, null, null]
  }
}

const cell = (index: number): Target => ({ shape: 'cell', index })
const FREEZE_TURNS = 3
const frozen = (id: string, faction: Faction, overrides: Partial<Monster> = {}) =>
  createMonster(id, faction, { frozenTurns: FREEZE_TURNS, ...overrides })

describe('freeze spell', () => {
  it('freezes any monster, friend or foe without spending gold', () => {
    const state = createState(3, 1, [[0, createMonster('ally', 'player')], [2, createMonster('enemy', 'enemy')]], 'freeze')

    const enemy = castSpell(state, 0, [cell(2)])
    const ally = castSpell(state, 0, [cell(0)])

    expect(SPELLS.freeze.cost).toBe(5)
    expect(enemy.state.gold).toBe(100)
    expect(enemy.state.cells[2]).toMatchObject({ id: 'enemy', frozenTurns: 1 })
    expect(ally.state.cells[0]).toMatchObject({ id: 'ally', frozenTurns: 1 })
    expect(enemy.state.cells[2]?.frozenDamagePercent).toBeUndefined()
    expect(state.cells[2]?.frozenTurns).toBeUndefined()
  })

  it('uses independent duration and damage upgrades', () => {
    const state = createState(3, 1, [[0, createMonster('ally', 'player')], [2, createMonster('enemy', 'enemy')]], 'freeze')
    for (const [level, percent] of [[1, 0], [2, 2.5], [3, 5], [4, 7.5], [5, 10]] as const) {
      state.spellUpgrades = { freeze: { duration: 4, damage: level } }
      const result = castSpell(state, 0, [cell(2)])
      expect(result.state.cells[2]?.frozenTurns).toBe(4)
      expect(result.state.cells[2]?.frozenDamagePercent).toBe(percent || undefined)
      expect(getSpellDescription('freeze', state.spellUpgrades)).toContain(`${percent}%`)
    }
    for (const duration of [1, 2, 3, 4]) {
      state.spellUpgrades = { freeze: { duration } }
      expect(castSpell(state, 0, [cell(0)]).state.cells[0]?.frozenTurns).toBe(duration)
    }
  })

  it.each([[1, 0], [2, 3], [3, 5], [4, 8], [5, 10]] as const)(
    'deals the rounded damage for upgrade level %i',
    (level, damage) => {
      const state = createState(6, 2, [
        [0, createMonster('ice', 'enemy', { hp: 100, maxHp: 100 })],
        [6, createMonster('ally', 'player')]
      ], 'freeze')
      state.spellUpgrades = { freeze: { damage: level } }
      const active = castSpell(state, 0, [cell(0)]).state
      const result = executeTurn(active, 'right')
      expect(result.stateBeforeSpawn?.cells[0]?.hp).toBe(100 - damage)
      expect(result.stateBeforeSpawn?.cells[0]?.frozenTurns).toBeUndefined()
    }
  )

  it('cannot target a monster that is already frozen', () => {
    const state = createState(3, 1, [[0, frozen('ally', 'player')]], 'freeze')

    expect(castSpell(state, 0, [cell(0)]).valid).toBe(false)
  })
})

describe('frozen monsters', () => {
  it('do not slide and block other monsters', () => {
    const state = createState(4, 1, [[0, createMonster('ally', 'player', { typeId: 'griffin' })], [1, frozen('ice', 'player')]])

    const result = executeTurn(state, 'right')

    expect(result.valid).toBe(false)
    expect(executeTurn(state, 'left').valid).toBe(false)
  })

  it('do not merge with a matching monster sliding into them', () => {
    const state = createState(3, 1, [[0, createMonster('ally', 'player')], [2, frozen('ice', 'player')]])

    const result = executeTurn(state, 'right')

    expect(result.events.some(event => event.type === 'merge')).toBe(false)
    expect(result.stateBeforeSpawn?.cells.map(monster => monster?.id ?? null)).toEqual([null, 'ally', 'ice'])
  })

  it('cannot attack or counterattack while frozen', () => {
    const attacking = createState(3, 1, [[0, frozen('ice', 'player')], [1, createMonster('enemy', 'enemy', { movable: false })]])
    const countering = createState(3, 1, [[0, createMonster('enemy', 'enemy', { movable: false })], [1, frozen('ice', 'player')]])

    const attackResult = executeTurn(attacking, 'right')
    const counterResult = executeTurn(countering, 'right')

    expect(attackResult.events).not.toContainEqual(expect.objectContaining({ attackerId: 'ice' }))
    expect(attackResult.state.cells[1]?.hp).toBe(8)
    expect(counterResult.events).toContainEqual({
      type: 'attack',
      attackerId: 'enemy',
      targetId: 'ice',
      damage: 2
    })
    expect(counterResult.events).not.toContainEqual(expect.objectContaining({
      type: 'counter',
      attackerId: 'ice'
    }))
    expect(counterResult.state.cells[0]?.hp).toBe(8)
    expect(counterResult.state.cells[1]?.hp).toBe(6)
  })

  it(`thaw after ${FREEZE_TURNS} valid turns and slide again`, () => {
    let state = createState(1, 8, [[0, frozen('ice', 'enemy')], [1, createMonster('ally', 'player')]])
    state.spawnQueue = state.spawnQueue.map(() => ({ kind: 'friend', typeId: 'griffin', tier: 1 }))
    const turnsLeft: (number | undefined)[] = []

    for (let turn = 0; turn < FREEZE_TURNS; turn++) {
      const next = executeTurn(state, turn % 2 === 0 ? 'down' : 'up').state
      const ice = next.cells.find(monster => monster?.id === 'ice')
      turnsLeft.push(ice?.frozenTurns)
      state = { ...next, cells: [ice ?? null, createMonster('ally', 'player'), ...Array(6).fill(null)] }
    }

    expect(turnsLeft).toEqual([2, 1, undefined])
    expect(state.cells[0] && 'frozenTurns' in state.cells[0]).toBe(false)
    expect(executeTurn({ ...state, cells: state.cells.with(1, null) }, 'down').state.cells[7]?.id).toBe('ice')
  })

  it('stay frozen through an inactive swipe', () => {
    const state = createState(2, 1, [[0, frozen('ice', 'player')]])

    const result = executeTurn(state, 'left')

    expect(result.valid).toBe(false)
    expect(result.state.cells[0]?.frozenTurns).toBe(FREEZE_TURNS)
  })

  it('survive saving and restoring a game', () => {
    const state = createState(2, 1, [[0, frozen('ice', 'player')]])

    expect(persistedGameStateSchema.parse(state).cells[0]?.frozenTurns).toBe(FREEZE_TURNS)
  })

  it('ticks after valid turns including the last, snapshots damage, and survives save and resume', () => {
    const state = createState(6, 2, [
      [0, createMonster('ice', 'enemy', { hp: 100, maxHp: 100 })],
      [6, createMonster('ally', 'player')]
    ], 'freeze')
    state.spellUpgrades = { freeze: { duration: 4, damage: 5 } }
    let active = castSpell(state, 0, [cell(0)]).state
    active.spellUpgrades = { freeze: { duration: 1, damage: 1 } }
    expect(executeTurn(active, 'left').valid).toBe(false)
    expect(active.cells[0]).toMatchObject({ hp: 100, frozenTurns: 4, frozenDamagePercent: 10 })

    for (let turn = 0; turn < 4; turn++) {
      const result = executeTurn(active, turn % 2 === 0 ? 'right' : 'left')
      expect(result.valid).toBe(true)
      active = result.stateBeforeSpawn!
      expect(active.cells[0]?.hp).toBe(90 - turn * 10)
      expect(active.cells[0]?.frozenTurns).toBe(turn < 3 ? 3 - turn : undefined)
      if (turn === 1) active = { ...active, ...persistedGameStateSchema.parse(active) }
    }
    expect(active.cells[0]?.frozenDamagePercent).toBeUndefined()
  })

  it('rounds damage up for allies and enemies, rewards enemy deaths once and emits death events', () => {
    const state = createState(3, 2, [
      [0, frozen('ally-ice', 'player', { hp: 1, maxHp: 11, frozenDamagePercent: 2.5 })],
      [1, frozen('enemy-ice', 'enemy', { hp: 1, maxHp: 11, tier: 2, frozenDamagePercent: 2.5 })],
      [3, createMonster('mover', 'player')]
    ])
    const result = executeTurn(state, 'right')
    expect(result.stateBeforeSpawn?.cells[0]).toBeNull()
    expect(result.stateBeforeSpawn?.cells[1]).toBeNull()
    expect(result.events).toContainEqual({ type: 'death', monsterId: 'ally-ice', at: 0 })
    expect(result.events).toContainEqual({ type: 'death', monsterId: 'enemy-ice', at: 1 })
    expect(result.events.filter(event => event.type === 'death')).toHaveLength(2)
    expect(result.state.gold).toBe(state.gold + DEFAULT_GAME_CONFIG.enemyDefeatReward.gold)
    expect(result.state.xp).toBe(state.xp + DEFAULT_GAME_CONFIG.enemyDefeatReward.xp)
    expect(result.state.score).toBe(getEnemyDefeatScore(2))
  })

  it('does not damage or reward a frozen enemy again if combat already defeated it', () => {
    const state = createState(3, 1, [
      [0, frozen('ice', 'enemy', { hp: 1, frozenDamagePercent: 10 })],
      [1, createMonster('ally', 'player', { movable: false })]
    ])
    const result = executeTurn(state, 'left')
    expect(result.events.filter(event => event.type === 'death')).toEqual([{ type: 'death', monsterId: 'ice', at: 0 }])
    expect(result.state.score).toBe(getEnemyDefeatScore(1))
    expect(result.state.gold).toBe(state.gold + DEFAULT_GAME_CONFIG.enemyDefeatReward.gold)
  })

  it('ends the game when freeze damage defeats the last ally and an enemy spawns', () => {
    const state = createState(2, 2, [
      [0, frozen('ice', 'player', { hp: 1, frozenDamagePercent: 2.5 })],
      [2, createMonster('enemy', 'enemy')]
    ])
    state.spawnQueue[0] = { kind: 'enemy', typeId: 'skeletDragon', tier: 1 }
    const result = executeTurn(state, 'right')
    expect(result.state.gameOverReason).toBe('no-friendly-monsters')
    expect(result.events).toContainEqual({ type: 'death', monsterId: 'ice', at: 0 })
  })

  it('validates freeze upgrade and active damage values, and accepts legacy freezes', () => {
    const state = createState(2, 1, [[0, frozen('ice', 'player')]])
    expect(persistedGameStateSchema.parse(state).cells[0]?.frozenDamagePercent).toBeUndefined()
    for (const freeze of [{ duration: 0 }, { duration: 5 }, { duration: 1.5 }, { damage: 0 }, { damage: 6 }, { damage: 2.5 }]) {
      expect(persistedGameStateSchema.safeParse({ ...state, spellUpgrades: { freeze } }).success).toBe(false)
      expect(() => getSpellDescription('freeze', { freeze })).toThrow()
    }
    for (const percent of [0, 1, 11]) {
      const cells = [{ ...state.cells[0]!, frozenDamagePercent: percent }, null]
      expect(persistedGameStateSchema.safeParse({ ...state, cells }).success).toBe(false)
    }
  })
})
