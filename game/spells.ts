import {
  DEFAULT_GAME_CONFIG,
  getEnemyDefeatScore,
  getFriendlyMergeScore,
  getMonsterStats,
  getMonsterTypeIds
} from './config'
import { freezeMonster, isFrozen } from './freezing'
import { createRock, isObstacle, ROCK_HITS } from './obstacles'
import { getFreezeDamagePercent, getFreezeDuration, getHealPercent, getHealRange, getHealTargetCount, getSpellRange, getShieldDuration, getShieldReductionPercent, getSpellDamagePercent, SPELL_UPGRADE_DEFINITIONS, UPGRADE_IDS } from './spellUpgrades'
import { isShielded, reduceShieldedDamage } from './shielding'
import { getTargetCells, isValidSelection } from './targeting'
import type { Target, TargetStep } from './targeting'
import type { GameState, Monster, SpellId, SpellUpgrades } from './types'

export interface SpellDefinition {
  name: string
  description: string | ((upgrades: Readonly<SpellUpgrades>) => string)
  cost: number
  targets: TargetStep[] | ((upgrades: Readonly<SpellUpgrades>) => TargetStep[])
  cast: (state: GameState, ...targets: Target[]) => GameState
}

export interface SpellResult {
  state: GameState
  valid: boolean
}

function fireball(state: GameState, target: Target): GameState {
  return damage(state, [target.index], getSpellDamagePercent('fireball', state.spellUpgrades))
}

function fireballBarrage(state: GameState, line: Target): GameState {
  return damage(state, getTargetCells(state, line), getSpellDamagePercent('fireballBarrage', state.spellUpgrades))
}

function backstab(state: GameState, attacker: Target, target: Target): GameState {
  const amount = Math.ceil(monsterAt(state, attacker).atk * getSpellDamagePercent('backstab', state.spellUpgrades) / 100)
  return damageMonster(state, target.index, amount)
}

function move(state: GameState, from: Target, to: Target): GameState {
  return withCells(state, [from.index, null], [to.index, monsterAt(state, from)])
}

function swap(state: GameState, first: Target, second: Target): GameState {
  return withCells(
    state,
    [first.index, monsterAt(state, second)],
    [second.index, monsterAt(state, first)]
  )
}

function typeChange(state: GameState, target: Target): GameState {
  const monster = monsterAt(state, target)
  const typeId = getNextPlayerType(monster.typeId, state)
  const { maxHp, atk } = getMonsterStats(typeId, monster.tier, state.config)
  const hp = Math.max(1, Math.round(maxHp * monster.hp / monster.maxHp))

  return withCells(state, [target.index, { ...monster, typeId, maxHp, atk, hp }])
}

function fusion(state: GameState, base: Target, material: Target): GameState {
  const monster = monsterAt(state, base)

  return withCells(
    { ...state, score: state.score + getFriendlyMergeScore(monster.tier, state.config) },
    [base.index, raiseTier(monster, state)],
    [material.index, null]
  )
}

function convertEnemy(state: GameState, target: Target): GameState {
  return withCells(state, [target.index, { ...monsterAt(state, target), faction: 'player' }])
}

function heal(state: GameState, ...targets: Target[]): GameState {
  const percent = getHealPercent(state.spellUpgrades)
  return withCells(state, ...targets.map((target): [number, Monster] => {
    const monster = monsterAt(state, target)
    const restored = Math.ceil(monster.maxHp * percent / 100)
    return [target.index, { ...monster, hp: Math.min(monster.maxHp, monster.hp + restored) }]
  }))
}

function evolve(state: GameState, target: Target): GameState {
  return withCells(state, [target.index, raiseTier(monsterAt(state, target), state)])
}

function placeRock(state: GameState, target: Target): GameState {
  return withCells(state, [target.index, createRock(`rock-${state.turn}-${target.index}`)])
}

function freeze(state: GameState, target: Target): GameState {
  return withCells(state, [target.index, freezeMonster(monsterAt(state, target), getFreezeDuration(state.spellUpgrades), getFreezeDamagePercent(state.spellUpgrades))])
}

function shield(state: GameState, target: Target): GameState {
  return withCells(state, [target.index, {
    ...monsterAt(state, target),
    shieldTurns: getShieldDuration(state.spellUpgrades),
    shieldReductionPercent: getShieldReductionPercent(state.spellUpgrades)
  }])
}

export const SPELLS: Record<SpellId, SpellDefinition> = {
  fireball: {
    name: 'Fireball',
    description: upgrades => `Deals ${getSpellDamagePercent('fireball', upgrades)}% of maximum HP as damage to any monster, friend or foe, rounded up.`,
    cost: 5,
    targets: [{ kind: 'anyMonster', prompt: 'Pick a monster to burn' }],
    cast: fireball
  },
  fireballBarrage: {
    name: 'Fireball Barrage',
    description: upgrades => `Deals ${getSpellDamagePercent('fireballBarrage', upgrades)}% of maximum HP as damage to every monster, friend or foe, in a row or column with an enemy, rounded up.`,
    cost: 5,
    targets: [{ kind: 'enemyLine', prompt: 'Pick a row or column to bombard' }],
    cast: fireballBarrage
  },
  move: {
    name: 'Move',
    description: upgrades => `Moves ${upgrades.move?.enemyTargeting ? 'any monster, friend or foe,' : 'one of your monsters'} to a free cell within range ${getSpellRange('move', upgrades)}, including diagonally.`,
    cost: 5,
    targets: upgrades => [
      upgrades.move?.enemyTargeting
        ? { kind: 'anyMonster', prompt: 'Pick any monster' }
        : { kind: 'ownMonster', prompt: 'Pick one of your monsters' },
      { kind: 'freeCell', prompt: 'Pick a free cell within range to move it to', range: { fromStep: 0, distance: getSpellRange('move', upgrades) } }
    ],
    cast: move
  },
  swap: {
    name: 'Swap',
    description: upgrades => `Swaps the places of ${upgrades.swap?.enemyTargeting ? 'any two monsters, friend or foe,' : 'two of your monsters'} within range ${getSpellRange('swap', upgrades)}, including diagonally.`,
    cost: 5,
    targets: upgrades => [
      upgrades.swap?.enemyTargeting
        ? { kind: 'anyMonster', prompt: 'Pick any monster' }
        : { kind: 'ownMonster', prompt: 'Pick one of your monsters' },
      upgrades.swap?.enemyTargeting
        ? { kind: 'anyMonster', prompt: 'Pick a monster within range to swap with', range: { fromStep: 0, distance: getSpellRange('swap', upgrades) } }
        : { kind: 'ownMonster', prompt: 'Pick a monster of yours within range to swap with', range: { fromStep: 0, distance: getSpellRange('swap', upgrades) } }
    ],
    cast: swap
  },
  typeChange: {
    name: 'Type Change',
    description: 'Turns one of your monsters into another type of the same level.',
    cost: 5,
    targets: [{ kind: 'ownMonster', prompt: 'Pick one of your monsters to transform' }],
    cast: typeChange
  },
  fusion: {
    name: 'Fusion',
    description: 'Fuses two neighboring monsters of yours of the same level, including diagonally. The first pick sets the type.',
    cost: 40,
    targets: [
      { kind: 'ownMonster', prompt: 'Pick the monster that grows' },
      {
        kind: 'ownMonster',
        prompt: 'Pick a neighboring same-level monster to fuse into it',
        range: { fromStep: 0, distance: 1 },
        accepts: (monster, [base]) => monster.tier === base?.tier
      }
    ],
    cast: fusion
  },
  convertEnemy: {
    name: 'Convert Enemy',
    description: 'Turns one enemy into a monster of yours.',
    cost: 50,
    targets: [{ kind: 'enemyMonster', prompt: 'Pick an enemy to win over' }],
    cast: convertEnemy
  },
  heal: {
    name: 'Heal',
    description: upgrades => `Restores ${getHealPercent(upgrades)}% of maximum HP, rounded up, to up to ${getHealTargetCount(upgrades)} wounded monster(s) of yours. Additional targets must be within range ${getHealRange(upgrades)} of the first, including diagonally.`,
    cost: 5,
    targets: upgrades => Array.from({ length: getHealTargetCount(upgrades) }, (_, index): TargetStep => ({
      kind: 'ownMonster',
      prompt: index === 0 ? 'Pick a wounded monster of yours' : 'Pick another wounded monster within range or cast',
      optional: index > 0,
      ...(index > 0 ? { range: { fromStep: 0, distance: getHealRange(upgrades) } } : {}),
      accepts: monster => monster.hp < monster.maxHp
    })),
    cast: heal
  },
  evolve: {
    name: 'Evolve',
    description: 'Raises one of your monsters to the next level at full health.',
    cost: 50,
    targets: [{ kind: 'ownMonster', prompt: 'Pick one of your monsters to evolve' }],
    cast: evolve
  },
  rock: {
    name: 'Rock',
    description: `Places a rock on a free cell. It never moves and blocks the way until monsters have been swiped against it ${ROCK_HITS} times.`,
    cost: 1,
    targets: [{ kind: 'freeCell', prompt: 'Pick a free cell for the rock' }],
    cast: placeRock
  },
  freeze: {
    name: 'Freeze',
    description: upgrades => `Freezes any monster, friend or foe, for ${getFreezeDuration(upgrades)} turn(s). It cannot move, merge, or fight and takes ${getFreezeDamagePercent(upgrades)}% of maximum HP as damage per turn, rounded up.`,
    cost: 5,
    targets: [{
      kind: 'anyMonster',
      prompt: 'Pick a monster to freeze',
      accepts: monster => !isFrozen(monster)
    }],
    cast: freeze
  },
  shield: {
    name: 'Shield',
    description: upgrades => `Shields one of your monsters for ${getShieldDuration(upgrades)} valid turn(s), reducing incoming damage by ${getShieldReductionPercent(upgrades)}%. Remaining damage is rounded up.`,
    cost: 5,
    targets: [{
      kind: 'ownMonster',
      prompt: 'Pick one of your monsters to shield',
      accepts: monster => !isShielded(monster)
    }],
    cast: shield
  },
  backstab: {
    name: 'Backstab',
    description: upgrades => `One of your unfrozen monsters attacks an enemy within range ${getSpellRange('backstab', upgrades)}, including diagonally, for ${getSpellDamagePercent('backstab', upgrades)}% of its attack, rounded up. Neither monster moves or counterattacks.`,
    cost: 5,
    targets: upgrades => [
      { kind: 'ownMonster', prompt: 'Pick one of your monsters to attack', accepts: monster => !isFrozen(monster) },
      { kind: 'enemyMonster', prompt: 'Pick an enemy within range', range: { fromStep: 0, distance: getSpellRange('backstab', upgrades) } }
    ],
    cast: backstab
  }
}

export function getSpellDescription(spellId: SpellId, upgrades: Readonly<SpellUpgrades>): string {
  const description = SPELLS[spellId].description
  return typeof description === 'function' ? description(upgrades) : description
}

export function getSpellTargets(spellId: SpellId, upgrades: Readonly<SpellUpgrades>): TargetStep[] {
  const targets = SPELLS[spellId].targets
  return typeof targets === 'function' ? targets(upgrades) : targets
}

export function getSpellCost(spellId: SpellId, upgrades: Readonly<SpellUpgrades>, modifier = 1): number {
  const upgradeCount = UPGRADE_IDS.reduce((count, id) => {
    const upgrade = SPELL_UPGRADE_DEFINITIONS[id]
    return count + (upgrade.spellId === spellId ? upgrade.level(upgrades) - 1 : 0)
  }, 0)
  return Math.round((SPELLS[spellId].cost + upgradeCount) * modifier)
}

/** Casts and consumes a banked spell without spending gold or using a turn. */
export function castSpell(state: GameState, slot: number, targets: Target[]): SpellResult {
  const config = state.config ?? DEFAULT_GAME_CONFIG
  const spellId = state.spellSlots[slot]
  const spell = spellId ? SPELLS[spellId] : null
  if (
    !spell || !spellId
    || !config.availableSpells.includes(spellId)
    || state.gameOver || state.shop
    || !isValidSelection(state, getSpellTargets(spellId, state.spellUpgrades), targets)
  ) {
    return { state, valid: false }
  }

  const next = spell.cast({
    ...state,
    spellSlots: state.spellSlots.with(slot, null)
  }, ...targets)
  const unlockTier = config.enemySpawnCurve ? undefined : config.enemyTierUnlockPlayerTier
  const reachedUnlockTier = typeof unlockTier === 'number' && next.cells.some(monster =>
    monster?.faction === 'player' && monster.tier >= unlockTier
  )

  return {
    state: {
      ...next,
      enemyTierUnlockTurn: next.enemyTierUnlockTurn ?? (reachedUnlockTier ? next.turn : null)
    },
    valid: true
  }
}

export function getSpellSprite(spellId: SpellId): string {
  const file = spellId.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)

  return `/sprites/spells/${file}.png`
}

function monsterAt(state: GameState, target: Target): Monster {
  const monster = state.cells[target.index]
  if (!monster) {
    throw new Error(`No monster at cell ${target.index}`)
  }

  return monster
}

function withCells(state: GameState, ...changes: [index: number, monster: Monster | null][]): GameState {
  const cells = [...state.cells]
  for (const [index, monster] of changes) {
    cells[index] = monster
  }

  return { ...state, cells }
}

function damage(state: GameState, indices: number[], percent: number): GameState {
  let next = state

  for (const index of indices) {
    const monster = state.cells[index]
    if (monster == null || isObstacle(monster)) continue

    next = damageMonster(next, index, Math.ceil(monster.maxHp * percent / 100))
  }

  return next
}

function damageMonster(state: GameState, index: number, amount: number): GameState {
  const monster = state.cells[index]
  if (!monster || isObstacle(monster)) return state
  const damage = reduceShieldedDamage(monster, amount)
  if (monster.hp > damage) {
    return withCells(state, [index, { ...monster, hp: monster.hp - damage }])
  }
  const next = withCells(state, [index, null])
  return monster.faction === 'enemy' ? rewardDefeat(next, monster) : next
}

function rewardDefeat(state: GameState, enemy: Monster): GameState {
  return {
    ...state,
    score: state.score + getEnemyDefeatScore(enemy.tier, state.config),
    gold: state.gold + (state.config ?? DEFAULT_GAME_CONFIG).enemyDefeatReward.gold,
    xp: state.xp + (state.config ?? DEFAULT_GAME_CONFIG).enemyDefeatReward.xp
  }
}

function raiseTier(monster: Monster, state: GameState): Monster {
  const tier = monster.tier + 1
  const { maxHp, atk } = getMonsterStats(monster.typeId, tier, state.config)

  return { ...monster, tier, maxHp, atk, hp: maxHp }
}

function getNextPlayerType(typeId: string, state: GameState): string {
  const typeIds = getMonsterTypeIds('player', state.config)
  const next = typeIds[(typeIds.indexOf(typeId) + 1) % typeIds.length]
  if (!next) {
    throw new Error('Cannot change type without configured player monster types')
  }

  return next
}
