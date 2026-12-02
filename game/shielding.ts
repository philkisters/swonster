import type { GameState, Monster } from './types'

export function isShielded(monster: Pick<Monster, 'shieldTurns'>): boolean {
  return (monster.shieldTurns ?? 0) > 0
}

export function reduceShieldedDamage(monster: Monster, damage: number): number {
  return isShielded(monster)
    ? Math.ceil(damage * (100 - (monster.shieldReductionPercent ?? 0)) / 100)
    : damage
}

export function advanceShieldedCells(cells: GameState['cells']): GameState['cells'] {
  return cells.map((monster) => {
    if (!monster || !isShielded(monster)) return monster
    const { shieldTurns = 0, shieldReductionPercent, ...unshielded } = monster
    return shieldTurns > 1
      ? { ...unshielded, shieldTurns: shieldTurns - 1, shieldReductionPercent }
      : unshielded
  })
}
