import type { GameEvent, GameState, Monster } from './types'
import { reduceShieldedDamage } from './shielding'

export function isFrozen(monster: Pick<Monster, 'frozenTurns'>): boolean {
  return (monster.frozenTurns ?? 0) > 0
}

export function freezeMonster(monster: Monster, duration: number, damagePercent: number): Monster {
  const { frozenDamagePercent: _previousDamage, ...unfrozen } = monster
  return { ...unfrozen, frozenTurns: duration, ...(damagePercent > 0 ? { frozenDamagePercent: damagePercent } : {}) }
}

/** Applies end-of-turn freeze damage before reducing the remaining duration. */
export function advanceFrozenCells(cells: GameState['cells']): {
  cells: GameState['cells']
  deaths: Monster[]
  events: GameEvent[]
} {
  const deaths: Monster[] = []
  const events: GameEvent[] = []
  const nextCells = cells.map((monster, index) => {
    if (!monster || !isFrozen(monster)) return monster

    const damage = reduceShieldedDamage(monster, Math.ceil(monster.maxHp * (monster.frozenDamagePercent ?? 0) / 100))
    if (damage >= monster.hp) {
      deaths.push(monster)
      events.push({ type: 'death', monsterId: monster.id, at: index })
      return null
    }

    const { frozenTurns = 0, frozenDamagePercent, ...thawed } = monster
    const remaining = { ...thawed, hp: monster.hp - damage }
    return frozenTurns > 1
      ? { ...remaining, frozenTurns: frozenTurns - 1, ...(frozenDamagePercent === undefined ? {} : { frozenDamagePercent }) }
      : remaining
  })

  return { cells: nextCells, deaths, events }
}
