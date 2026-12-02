import { describe, expect, it } from 'vitest'
import { DEFAULT_GAME_CONFIG, ENEMY_TIER_PROGRESSION, ENEMY_TIER_UNLOCK_PLAYER_TIER, getMonsterStats } from '../game/config'
import { createSpawnQueue } from '../game/spawning'
import { createSpellSlots } from '../game/spellSlots'
import { castSpell, getSpellDescription, getSpellTargets, SPELLS } from '../game/spells'
import { persistedGameStateSchema } from '../game/stateValidation'
import { getTargetOptions, hasTargets } from '../game/targeting'
import type { Target } from '../game/targeting'
import type { Faction, GameState, Monster, SpellId } from '../game/types'

function createMonster(id: string, faction: Faction, overrides: Partial<Monster> = {}): Monster {
  const typeId = overrides.typeId ?? (faction === 'player' ? 'dragon' : 'skeletDragon')
  const stats = getMonsterStats(typeId, overrides.tier ?? 1)

  return { id, faction, typeId, tier: 1, hp: stats.maxHp, maxHp: stats.maxHp, atk: stats.atk, movable: true, ...overrides }
}

const STARTING_GOLD = Math.max(...Object.values(SPELLS).map(spell => spell.cost))

function createState(spellId: SpellId, monsters: [number, Monster][], gold = STARTING_GOLD): GameState {
  const cells: GameState['cells'] = Array(9).fill(null)
  for (const [index, monster] of monsters) {
    cells[index] = monster
  }

  return {
    width: 3,
    height: 3,
    cells,
    turn: 4,
    score: 0,
    gold,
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

describe('backstab', () => {
  it.each([[1, 2], [2, 4], [3, 6], [4, 7]])('deals level %i attack damage without moving or counterattacking', (level, damage) => {
    const attacker = createMonster('attacker', 'player', { atk: 7, hp: 3 })
    const enemy = createMonster('enemy', 'enemy', { hp: 100, maxHp: 100, atk: 50 })
    const state = createState('backstab', [[0, attacker], [4, enemy]])
    state.spellUpgrades = { backstab: { damage: level } }

    const result = castSpell(state, 0, [cell(0), cell(4)])

    expect(result.valid).toBe(true)
    expect(result.state.cells[0]).toEqual(attacker)
    expect(result.state.cells[4]?.hp).toBe(100 - damage)
    expect(result.state.turn).toBe(state.turn)
    expect(result.state.spellSlots[0]).toBeNull()
    expect(getSpellDescription('backstab', state.spellUpgrades)).toContain(`${level * 25}%`)
  })

  it.each([1, 2, 3, 4])('targets within diagonal range %i and rejects targets beyond it', (range) => {
    const state = createState('backstab', [])
    state.width = 6
    state.height = 6
    state.cells = Array(36).fill(null)
    state.cells[0] = createMonster('attacker', 'player')
    state.cells[range * 7] = createMonster('in-range', 'enemy')
    state.cells[(range + 1) * 7] = createMonster('too-far', 'enemy')
    state.spellUpgrades = { backstab: { range } }

    const targets = getSpellTargets('backstab', state.spellUpgrades)
    expect(getTargetOptions(state, targets, [cell(0)])).toEqual([cell(range * 7)])
    expect(castSpell(state, 0, [cell(0), cell(range * 7)]).valid).toBe(true)
    expect(castSpell(state, 0, [cell(0), cell((range + 1) * 7)]).valid).toBe(false)
  })

  it('only lets unfrozen allies attack enemies, excluding impossible first picks', () => {
    const state = createState('backstab', [
      [0, createMonster('frozen', 'player', { frozenTurns: 1 })],
      [1, createMonster('enemy', 'enemy')],
      [2, createMonster('ally', 'player')],
      [6, createMonster('distant', 'player')]
    ])
    const targets = getSpellTargets('backstab', state.spellUpgrades)
    expect(getTargetOptions(state, targets, [])).toEqual([cell(2)])
    expect(castSpell(state, 0, [cell(0), cell(1)]).valid).toBe(false)
    expect(castSpell(state, 0, [cell(1), cell(2)]).valid).toBe(false)
    expect(castSpell(state, 0, [cell(2), cell(0)]).valid).toBe(false)
  })

  it('honors shields and awards configured enemy defeat rewards exactly once', () => {
    const attacker = createMonster('attacker', 'player', { atk: 40 })
    const enemy = createMonster('enemy', 'enemy', { hp: 5, maxHp: 100, shieldTurns: 1, shieldReductionPercent: 50 })
    const state = createState('backstab', [[0, attacker], [1, enemy]])
    state.config = { ...DEFAULT_GAME_CONFIG, enemyDefeatReward: { score: 25, gold: 7, xp: 9 } }

    const result = castSpell(state, 0, [cell(0), cell(1)])
    expect(result.state.cells[1]).toBeNull()
    expect(result.state.cells[0]).toEqual(attacker)
    expect(result.state).toMatchObject({ score: 25, gold: state.gold + 7, xp: 9 })

    const protectedState = { ...state, cells: state.cells.with(1, { ...enemy, shieldReductionPercent: 100 }) }
    expect(castSpell(protectedState, 0, [cell(0), cell(1)]).state.cells[1]?.hp).toBe(5)
  })

  it('persists and validates independent backstab upgrades', () => {
    const state = createState('backstab', [[0, createMonster('ally', 'player')], [1, createMonster('enemy', 'enemy')]])
    const upgrades = { backstab: { range: 4, damage: 4 } }
    expect(persistedGameStateSchema.parse({ ...state, spellUpgrades: upgrades }).spellUpgrades).toEqual(upgrades)
    for (const backstab of [{ range: 0 }, { range: 5 }, { range: 1.5 }, { damage: 0 }, { damage: 5 }, { damage: 1.5 }]) {
      expect(persistedGameStateSchema.safeParse({ ...state, spellUpgrades: { backstab } }).success).toBe(false)
      expect(() => getSpellDescription('backstab', { backstab })).toThrow()
    }
  })
})

describe('casting banked spells', () => {
  it('casts for free, empties the slot and does not use up a turn', () => {
    const state = createState('heal', [[0, createMonster('ally', 'player', { hp: 1 })]])

    const result = castSpell(state, 0, [cell(0)])

    expect(result.valid).toBe(true)
    expect(result.state.gold).toBe(STARTING_GOLD)
    expect(result.state.spellSlots).toEqual([null, null, null, null])
    expect(result.state.turn).toBe(4)
    expect(result.state.spawnQueue).toBe(state.spawnQueue)
    expect(state.cells[0]?.hp).toBe(1)
  })

  it('casts without gold and rejects empty slots or invalid targets', () => {
    const monsters: [number, Monster][] = [[0, createMonster('ally', 'player')], [1, createMonster('enemy', 'enemy')]]
    const broke = createState('fireball', monsters, SPELLS.fireball.cost - 1)
    const state = createState('fireball', monsters)

    expect(castSpell(broke, 0, [cell(1)]).valid).toBe(true)
    expect(castSpell(state, 1, [cell(1)]).valid).toBe(false)
    expect(castSpell(state, 0, [cell(2)]).valid).toBe(false)
    expect(castSpell(state, 0, []).valid).toBe(false)
    expect(castSpell({ ...state, gameOver: true }, 0, [cell(1)]).valid).toBe(false)
  })

  it('rejects a spell excluded from the run configuration', () => {
    const state = createState('heal', [[0, createMonster('ally', 'player', { hp: 1 })]])
    state.config = { ...DEFAULT_GAME_CONFIG, availableSpells: ['fireball'] }
    expect(castSpell(state, 0, [cell(0)])).toEqual({ state, valid: false })
  })
})

describe('spell effects', () => {
  it('uses the run configuration when a spell defeats an enemy', () => {
    const state = createState('fireball', [[1, createMonster('weak', 'enemy', { hp: 1 })]])
    state.config = { ...DEFAULT_GAME_CONFIG, enemyDefeatReward: { score: 25, gold: 7, xp: 9 } }

    const result = castSpell(state, 0, [cell(1)]).state
    expect(result).toMatchObject({ score: 25, gold: STARTING_GOLD + 7, xp: 9 })
  })

  it('fireball damages one enemy and rewards a kill', () => {
    const tough = createMonster('tough', 'enemy', { tier: 2, hp: 12, maxHp: 12 })
    const weak = createMonster('weak', 'enemy', { hp: 1 })
    const state = createState('fireball', [[0, tough], [1, weak]])

    const wounded = castSpell(state, 0, [cell(0)]).state
    const killed = castSpell(state, 0, [cell(1)]).state

    expect(wounded.cells[0]?.hp).toBe(9)
    expect(wounded.score).toBe(0)
    expect(killed.cells[1]).toBeNull()
    expect(killed.gold).toBe(STARTING_GOLD + 1)
    expect(killed.score).toBeGreaterThan(0)
    expect(killed.xp).toBeGreaterThan(0)
  })

  it('fireball damages and defeats own monsters without a reward', () => {
    const tough = createMonster('tough', 'player')
    const weak = createMonster('weak', 'player', { hp: 2 })
    const state = createState('fireball', [[0, tough], [1, weak]])

    const wounded = castSpell(state, 0, [cell(0)]).state
    const killed = castSpell(state, 0, [cell(1)]).state

    expect(wounded.cells[0]?.hp).toBe(8)
    expect(killed.cells[1]).toBeNull()
    expect(killed.cells[0]).toBe(tough)
    expect(killed.gold).toBe(STARTING_GOLD)
    expect(killed.score).toBe(0)
    expect(killed.xp).toBe(0)
  })

  it('fireball barrage damages every monster in the line, friend or foe', () => {
    const ally = createMonster('ally', 'player')
    const bystander = createMonster('enemy-3', 'enemy')
    const state = createState('fireballBarrage', [
      [3, createMonster('enemy-1', 'enemy')],
      [4, ally],
      [5, createMonster('enemy-2', 'enemy', { hp: 1 })],
      [8, bystander]
    ])

    const result = castSpell(state, 0, [{ shape: 'row', index: 1 }]).state

    expect(result.cells[3]?.hp).toBe(4)
    expect(result.cells[4]?.hp).toBe(8)
    expect(result.cells[5]).toBeNull()
    expect(result.cells[8]).toBe(bystander)
    expect(castSpell(state, 0, [{ shape: 'row', index: 0 }]).valid).toBe(false)
  })

  it('fireball barrage rewards only the enemies it defeats', () => {
    const state = createState('fireballBarrage', [
      [3, createMonster('ally', 'player', { hp: 2 })],
      [4, createMonster('enemy', 'enemy', { hp: 2 })],
      [5, createMonster('ally-2', 'player', { hp: 1 })]
    ])
    const enemyOnly = createState('fireballBarrage', [[4, createMonster('enemy', 'enemy', { hp: 2 })]])

    const result = castSpell(state, 0, [{ shape: 'row', index: 1 }]).state
    const expected = castSpell(enemyOnly, 0, [{ shape: 'row', index: 1 }]).state

    expect(result.cells.every(monster => monster === null)).toBe(true)
    expect(result.gold).toBe(STARTING_GOLD + 1)
    expect(result.score).toBe(expected.score)
    expect(result.xp).toBe(expected.xp)
  })

  it.each([
    ['fireball', 10, 9],
    ['fireballBarrage', 5, 12]
  ] as const)('%s scales independently by %i percentage points up to level %i', (spellId, increment, maxLevel) => {
    const other = spellId === 'fireball' ? 'fireballBarrage' : 'fireball'
    const state = createState(spellId, [[4, createMonster('enemy', 'enemy', { hp: 100, maxHp: 100 })]])
    const target: Target = spellId === 'fireball' ? cell(4) : { shape: 'row', index: 1 }

    for (let level = 1; level <= maxLevel; level++) {
      const upgraded = { ...state, spellUpgrades: { [spellId]: { damage: level }, [other]: { damage: 1 } } }
      const result = castSpell(upgraded, 0, [target]).state
      const percent = 20 + (level - 1) * increment
      expect(result.cells[4]?.hp ?? 0).toBe(100 - percent)
      expect(getSpellDescription(spellId, upgraded.spellUpgrades)).toContain(`${percent}%`)
      expect(getSpellDescription(other, upgraded.spellUpgrades)).toContain('20%')
    }
  })

  it('uses maximum HP for wounded targets and rounds up fractional damage', () => {
    const state = createState('fireball', [[0, createMonster('enemy', 'enemy', { hp: 5, maxHp: 11 })]])
    expect(castSpell(state, 0, [cell(0)]).state.cells[0]?.hp).toBe(2)
  })

  it('persists upgrade levels, migrates old states and rejects invalid levels', () => {
    const state = createState('fireball', [])
    const upgraded = { ...state, spellUpgrades: { fireball: { damage: 4 }, fireballBarrage: { damage: 12 } } }
    expect(persistedGameStateSchema.parse(upgraded).spellUpgrades).toEqual(upgraded.spellUpgrades)
    const { spellUpgrades: _upgrades, ...legacy } = state
    expect(persistedGameStateSchema.parse(legacy).spellUpgrades).toEqual({})
    for (const level of [0, 10, 1.5]) {
      const invalid = { ...state, spellUpgrades: { fireball: { damage: level } } }
      expect(persistedGameStateSchema.safeParse(invalid).success).toBe(false)
    }
    expect(persistedGameStateSchema.safeParse({
      ...state,
      spellUpgrades: { fireballBarrage: { damage: 13 } }
    }).success).toBe(false)
    expect(() => getSpellDescription('fireballBarrage', { fireballBarrage: { damage: 13 } }))
      .toThrow('Invalid fireballBarrage damage upgrade level')
  })

  it('validates and persists the independent movement upgrades', () => {
    const state = createState('move', [])
    const upgraded = { ...state, spellUpgrades: { move: { enemyTargeting: true, range: 4 }, swap: { range: 2 } } }
    expect(persistedGameStateSchema.parse(upgraded).spellUpgrades).toEqual(upgraded.spellUpgrades)
    expect(persistedGameStateSchema.parse({
      ...state, spellUpgrades: { move: { enemyTargeting: true } }
    }).spellUpgrades).toEqual({ move: { enemyTargeting: true } })
    expect(persistedGameStateSchema.safeParse({
      ...state, spellUpgrades: { move: { enemyTargeting: 'yes' } }
    }).success).toBe(false)
    for (const spellId of ['move', 'swap'] as const) {
      for (const range of [0, 5, 1.5]) {
        expect(persistedGameStateSchema.safeParse({
          ...state, spellUpgrades: { [spellId]: { range } }
        }).success).toBe(false)
        expect(() => getSpellTargets(spellId, { [spellId]: { range } })).toThrow(`Invalid ${spellId} range`)
      }
    }
  })

  it.each(['move', 'swap'] as const)('%s uses its own range from 1 to 4, including diagonals', (spellId) => {
    const other = spellId === 'move' ? 'swap' : 'move'
    for (let range = 1; range <= 4; range++) {
      const state = createState(spellId, [])
      state.width = 8
      state.height = 8
      state.cells = Array(64).fill(null)
      state.cells[0] = createMonster('first', 'player')
      const inRange = range * 9
      const outsideRange = (range + 1) * 9
      if (spellId === 'swap') {
        state.cells[inRange] = createMonster('near', 'player')
        state.cells[outsideRange] = createMonster('far', 'player')
      }
      state.spellUpgrades = { [spellId]: { range }, [other]: { range: 1 } }

      const steps = getSpellTargets(spellId, state.spellUpgrades)
      const options = getTargetOptions(state, steps, [cell(0)])
      expect(options).toContainEqual(cell(inRange))
      expect(options).not.toContainEqual(cell(outsideRange))
      expect(castSpell(state, 0, [cell(0), cell(inRange)]).valid).toBe(true)
      expect(castSpell(state, 0, [cell(0), cell(outsideRange)])).toEqual({ state, valid: false })
      expect(getSpellDescription(spellId, state.spellUpgrades)).toContain(`range ${range}`)
      expect(getSpellDescription(other, state.spellUpgrades)).toContain('range 1')
    }
  })

  it.each(['move', 'swap'] as const)('%s combines range and enemy-targeting upgrades', (spellId) => {
    const state = createState(spellId, [
      [0, createMonster('ally', 'player')],
      [8, createMonster('enemy', 'enemy')]
    ])
    state.spellUpgrades = { [spellId]: { range: 2, enemyTargeting: true } }
    const targets = spellId === 'move' ? [cell(8), cell(0)] : [cell(0), cell(8)]
    if (spellId === 'move') state.cells[0] = null
    const result = castSpell(state, 0, targets)
    expect(result.valid).toBe(true)
    expect(result.state.cells[0]?.id).toBe('enemy')
  })

  it('move requires its own upgrade to target enemies', () => {
    const monsters: [number, Monster][] = [[0, createMonster('ally', 'player')], [1, createMonster('enemy', 'enemy')]]
    const moveState = createState('move', monsters)
    const upgraded = { ...moveState, spellUpgrades: { move: { enemyTargeting: true } } }
    const swapOnly = { ...moveState, spellUpgrades: { swap: { enemyTargeting: true } } }

    const moved = castSpell(moveState, 0, [cell(0), cell(4)]).state

    expect(moved.cells[0]).toBeNull()
    expect(moved.cells[4]?.id).toBe('ally')
    expect(castSpell(moveState, 0, [cell(1), cell(4)]).valid).toBe(false)
    expect(castSpell(swapOnly, 0, [cell(1), cell(4)]).valid).toBe(false)
    expect(castSpell(moveState, 0, [cell(0), cell(1)]).valid).toBe(false)
    expect(castSpell(upgraded, 0, [cell(1), cell(4)]).state.cells[4]?.id).toBe('enemy')
    expect(getTargetOptions(moveState, getSpellTargets('move', moveState.spellUpgrades))).not.toContainEqual(cell(1))
    expect(getTargetOptions(upgraded, getSpellTargets('move', upgraded.spellUpgrades))).toContainEqual(cell(1))
    expect(getSpellDescription('move', upgraded.spellUpgrades)).toContain('friend or foe')
    expect(castSpell(upgraded, 0, [cell(1), cell(8)]).valid).toBe(false)
  })

  it('swap requires its own upgrade to select enemies at either step', () => {
    const monsters: [number, Monster][] = [
      [0, createMonster('ally', 'player')],
      [1, createMonster('ally-2', 'player')],
      [2, createMonster('enemy', 'enemy')],
      [5, createMonster('enemy-2', 'enemy')]
    ]
    const swapState = createState('swap', monsters)
    const upgraded = { ...swapState, spellUpgrades: { swap: { enemyTargeting: true } } }
    const moveOnly = { ...swapState, spellUpgrades: { move: { enemyTargeting: true } } }

    const swapped = castSpell(swapState, 0, [cell(0), cell(1)]).state
    const enemySwapped = castSpell(upgraded, 0, [cell(1), cell(2)]).state

    expect(swapped.cells.slice(0, 2).map(monster => monster?.id)).toEqual(['ally-2', 'ally'])
    expect(castSpell(swapState, 0, [cell(1), cell(2)]).valid).toBe(false)
    expect(castSpell(moveOnly, 0, [cell(1), cell(2)]).valid).toBe(false)
    expect(castSpell(swapState, 0, [cell(0), cell(0)]).valid).toBe(false)
    expect(enemySwapped.cells[1]?.id).toBe('enemy')
    expect(enemySwapped.cells[2]?.id).toBe('ally-2')
    expect(castSpell(upgraded, 0, [cell(2), cell(1)]).valid).toBe(true)
    expect(castSpell(upgraded, 0, [cell(2), cell(5)]).valid).toBe(true)
    expect(castSpell(upgraded, 0, [cell(0), cell(2)]).valid).toBe(false)
    expect(getTargetOptions(upgraded, getSpellTargets('swap', upgraded.spellUpgrades), [cell(1)])).toContainEqual(cell(2))
    expect(getSpellDescription('swap', upgraded.spellUpgrades)).toContain('friend or foe')
    const enemiesOnly = createState('swap', [[1, monsters[2]![1]], [2, monsters[3]![1]]])
    expect(hasTargets(enemiesOnly, getSpellTargets('swap', {}))).toBe(false)
    expect(hasTargets(enemiesOnly, getSpellTargets('swap', upgraded.spellUpgrades))).toBe(true)
  })

  it('move rejects distant moves without spending gold or the spell', () => {
    const state = createState('move', [[0, createMonster('ally', 'player')]])

    expect(castSpell(state, 0, [cell(0), cell(8)])).toEqual({ state, valid: false })
    expect(castSpell(state, 0, [cell(0), cell(4)]).valid).toBe(true)
  })

  it.each(['swap', 'fusion'] as const)('%s accepts diagonal neighbors and rejects distant monsters', (spellId) => {
    const state = createState(spellId, [
      [0, createMonster('first', 'player')],
      [4, createMonster('neighbor', 'player')],
      [8, createMonster('distant', 'player')]
    ])

    expect(castSpell(state, 0, [cell(0), cell(8)])).toEqual({ state, valid: false })
    expect(castSpell(state, 0, [cell(0), cell(4)]).valid).toBe(true)
  })

  it('type change switches to the other player type and keeps the health ratio', () => {
    const state = createState('typeChange', [[0, createMonster('ally', 'player', { tier: 2, hp: 10, maxHp: 20, atk: 4 })]])

    const changed = castSpell(state, 0, [cell(0)]).state.cells[0]

    expect(changed).toMatchObject({ id: 'ally', typeId: 'griffin', tier: 2, ...getMonsterStats('griffin', 2) })
    expect(changed?.hp).toBe(getMonsterStats('griffin', 2).maxHp / 2)
  })

  it('fusion merges two own monsters of the same level, even of different types', () => {
    const state = createState('fusion', [
      [0, createMonster('dragon', 'player', { hp: 1 })],
      [1, createMonster('griffin', 'player', { typeId: 'griffin' })],
      [2, createMonster('big', 'player', { tier: 2 })]
    ])

    const result = castSpell(state, 0, [cell(1), cell(0)]).state

    expect(result.cells[0]).toBeNull()
    expect(result.cells[1]).toMatchObject({ typeId: 'griffin', tier: 2, hp: getMonsterStats('griffin', 2).maxHp })
    expect(result.score).toBeGreaterThan(0)
    expect(castSpell(state, 0, [cell(0), cell(2)]).valid).toBe(false)
    expect(castSpell(state, 0, [cell(2), cell(0)]).valid).toBe(false)
  })

  it('convert enemy turns an enemy into a friendly monster', () => {
    const state = createState('convertEnemy', [[0, createMonster('enemy', 'enemy', { hp: 3 })]])

    expect(castSpell(state, 0, [cell(0)]).state.cells[0]).toMatchObject({
      id: 'enemy',
      faction: 'player',
      typeId: 'skeletDragon',
      hp: 3
    })
  })

  it('heal restores 25% of maximum HP to a wounded own monster only', () => {
    const state = createState('heal', [
      [0, createMonster('wounded', 'player', { hp: 2 })],
      [1, createMonster('healthy', 'player')]
    ])

    expect(castSpell(state, 0, [cell(0)]).state.cells[0]?.hp).toBe(5)
    expect(castSpell(state, 0, [cell(1)]).valid).toBe(false)
  })

  it.each([[1, 25], [2, 50], [3, 75], [4, 100]] as const)(
    'heal level %i restores %i%% of maximum HP, capped at full health',
    (level, percent) => {
      const state = createState('heal', [
        [0, createMonster('wounded', 'player', { hp: 1, maxHp: 100 })],
        [1, createMonster('nearly-full', 'player', { hp: 98, maxHp: 100 })]
      ])
      state.spellUpgrades = { heal: { healing: level } }
      expect(castSpell(state, 0, [cell(0)]).state.cells[0]?.hp).toBe(Math.min(100, 1 + percent))
      expect(castSpell(state, 0, [cell(1)]).state.cells[1]?.hp).toBe(100)
      expect(getSpellDescription('heal', state.spellUpgrades)).toContain(`${percent}%`)
    }
  )

  it('rounds healing up and applies independent upgrades to one, two or three distinct wounded allies', () => {
    const state = createState('heal', [
      [0, createMonster('one', 'player', { hp: 1, maxHp: 11 })],
      [1, createMonster('two', 'player', { hp: 2, maxHp: 10 })],
      [2, createMonster('three', 'player', { hp: 9, maxHp: 10 })],
      [3, createMonster('healthy', 'player')],
      [4, createMonster('enemy', 'enemy', { hp: 1 })]
    ])
    state.spellUpgrades = { heal: { targets: 3, range: 2 } }
    const steps = getSpellTargets('heal', state.spellUpgrades)
    expect(getSpellDescription('heal', state.spellUpgrades)).toContain('25%')
    expect(getSpellDescription('heal', state.spellUpgrades)).toContain('up to 3')
    expect(getTargetOptions(state, steps, [cell(0)])).toEqual([cell(1), cell(2)])
    for (const targets of [[cell(0)], [cell(0), cell(1)], [cell(0), cell(1), cell(2)]]) {
      const result = castSpell(state, 0, targets)
      expect(result.valid).toBe(true)
      expect(result.state.cells[0]?.hp).toBe(4)
      expect(result.state.cells[1]?.hp).toBe(targets.length >= 2 ? 5 : 2)
      expect(result.state.cells[2]?.hp).toBe(targets.length >= 3 ? 10 : 9)
      expect(result.state.gold).toBe(STARTING_GOLD)
    }
    for (const targets of [[], [cell(0), cell(0)], [cell(0), cell(3)], [cell(0), cell(4)], [cell(0), cell(1), cell(2), cell(3)]]) {
      expect(castSpell(state, 0, targets)).toEqual({ state, valid: false })
    }
    const singleTarget = { ...state, spellUpgrades: { heal: { healing: 4 } } }
    expect(castSpell(singleTarget, 0, [cell(0), cell(1)]).valid).toBe(false)
    expect(castSpell(singleTarget, 0, [cell(0)]).state.cells[0]?.hp).toBe(11)
    const twoTargets = { ...state, spellUpgrades: { heal: { healing: 2, targets: 2 } } }
    expect(castSpell(twoTargets, 0, [cell(0), cell(1)]).state.cells[0]?.hp).toBe(7)
    expect(castSpell(twoTargets, 0, [cell(0), cell(1), cell(2)]).valid).toBe(false)
    const oneWounded = createState('heal', [[0, createMonster('one', 'player', { hp: 1 })]])
    oneWounded.spellUpgrades = { heal: { targets: 3 } }
    expect(hasTargets(oneWounded, getSpellTargets('heal', oneWounded.spellUpgrades))).toBe(true)
    expect(castSpell(oneWounded, 0, [cell(0)]).valid).toBe(true)
  })

  it('limits additional heal targets to the first target’s upgraded range, including diagonals', () => {
    const state = createState('heal', [])
    state.width = 6
    state.height = 6
    state.cells = Array(36).fill(null)
    for (const index of [0, 1, 2, 3, 4, 5, 7]) {
      state.cells[index] = createMonster(`ally-${index}`, 'player', { hp: 1 })
    }

    for (const range of [1, 2, 3, 4]) {
      state.spellUpgrades = { heal: { targets: 3, ...(range > 1 ? { range } : {}) } }
      const steps = getSpellTargets('heal', state.spellUpgrades)
      expect(getSpellDescription('heal', state.spellUpgrades)).toContain(`range ${range}`)
      expect(getTargetOptions(state, steps)).toContainEqual(cell(5))
      expect(getTargetOptions(state, steps, [cell(0)])).toContainEqual(cell(7))
      expect(castSpell(state, 0, [cell(0), cell(range)]).valid).toBe(true)
      expect(castSpell(state, 0, [cell(0), cell(range + 1)]).valid).toBe(false)
    }

    state.spellUpgrades = { heal: { targets: 3 } }
    expect(castSpell(state, 0, [cell(0), cell(1), cell(2)]).valid).toBe(false)
    expect(castSpell(state, 0, [cell(5)]).valid).toBe(true)
    expect(castSpell(state, 0, [cell(5), cell(4)]).valid).toBe(true)
  })

  it('validates and persists independent heal upgrades', () => {
    const state = createState('heal', [])
    const upgraded = { ...state, spellUpgrades: { heal: { healing: 4, targets: 3, range: 4 } } }
    expect(persistedGameStateSchema.parse(upgraded).spellUpgrades).toEqual(upgraded.spellUpgrades)
    for (const heal of [{ healing: 0 }, { healing: 5 }, { targets: 0 }, { targets: 4 }, { targets: 1.5 }, { range: 0 }, { range: 5 }, { range: 1.5 }]) {
      expect(persistedGameStateSchema.safeParse({ ...state, spellUpgrades: { heal } }).success).toBe(false)
      expect(() => getSpellDescription('heal', { heal })).toThrow()
    }
  })

  it('evolve raises the level at full health and unlocks enemy tiers at level 3', () => {
    const { enemySpawnCurve: _curve, ...legacyRules } = DEFAULT_GAME_CONFIG
    const state = {
      ...createState('evolve', [[0, createMonster('ally', 'player', { tier: 2, hp: 1, maxHp: 20, atk: 4 })]]),
      config: { ...legacyRules, enemyTierProgression: ENEMY_TIER_PROGRESSION, enemyTierUnlockPlayerTier: ENEMY_TIER_UNLOCK_PLAYER_TIER }
    }

    const result = castSpell(state, 0, [cell(0)]).state

    expect(result.cells[0]).toMatchObject({ id: 'ally', tier: 3, ...getMonsterStats('dragon', 3) })
    expect(result.cells[0]?.hp).toBe(getMonsterStats('dragon', 3).maxHp)
    expect(result.enemyTierUnlockTurn).toBe(4)
  })

  it('does not track a legacy unlock for curve-based rules', () => {
    const state = createState('evolve', [[0, createMonster('ally', 'player', { tier: 2, hp: 1, maxHp: 20, atk: 4 })]])
    expect(castSpell(state, 0, [cell(0)]).state.enemyTierUnlockTurn).toBeNull()
  })
})
