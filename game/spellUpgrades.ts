import type { SpellId, SpellUpgrades } from './types'

export type DamageSpellId = 'fireball' | 'fireballBarrage' | 'backstab'
export type RangedSpellId = 'move' | 'swap' | 'backstab'

export const MAX_MOVEMENT_SPELL_RANGE = 4
export const MAX_HEAL_LEVEL = 4
export const MAX_HEAL_TARGETS = 3
export const MAX_HEAL_RANGE = 4
export const MAX_FREEZE_DURATION = 4
export const MAX_FREEZE_DAMAGE_LEVEL = 5
export const FREEZE_DAMAGE_PER_LEVEL = 2.5
export const MAX_SHIELD_DURATION = 4
export const MAX_SHIELD_REDUCTION_LEVEL = 4

export const DAMAGE_UPGRADE_RULES: Record<DamageSpellId, { base: number, perLevel: number, maxLevel: number }> = {
  fireball: { base: 20, perLevel: 10, maxLevel: 9 },
  fireballBarrage: { base: 20, perLevel: 5, maxLevel: 12 },
  backstab: { base: 25, perLevel: 25, maxLevel: 4 }
}

export const UPGRADE_IDS = [
  'fireball.damage', 'fireballBarrage.damage',
  'move.range', 'move.enemyTargeting', 'swap.range', 'swap.enemyTargeting',
  'heal.healing', 'heal.targets', 'heal.range', 'freeze.duration', 'freeze.damage',
  'shield.duration', 'shield.reduction', 'backstab.range', 'backstab.damage'
] as const
export type UpgradeId = typeof UPGRADE_IDS[number]

interface UpgradeDefinition {
  spellId: SpellId
  name: string
  maxLevel: number
  level: (upgrades: Readonly<SpellUpgrades>) => number
  apply: (upgrades: Readonly<SpellUpgrades>, level: number) => SpellUpgrades
  value: (level: number) => string
}

export const SPELL_UPGRADE_DEFINITIONS: Record<UpgradeId, UpgradeDefinition> = {
  'fireball.damage': {
    spellId: 'fireball', name: 'Fireball damage', maxLevel: DAMAGE_UPGRADE_RULES.fireball.maxLevel,
    level: u => u.fireball?.damage ?? 1,
    apply: (u, level) => ({ ...u, fireball: { damage: level } }),
    value: level => `${getSpellDamagePercent('fireball', { fireball: { damage: level } })}% damage`
  },
  'fireballBarrage.damage': {
    spellId: 'fireballBarrage', name: 'Barrage damage', maxLevel: DAMAGE_UPGRADE_RULES.fireballBarrage.maxLevel,
    level: u => u.fireballBarrage?.damage ?? 1,
    apply: (u, level) => ({ ...u, fireballBarrage: { damage: level } }),
    value: level => `${getSpellDamagePercent('fireballBarrage', { fireballBarrage: { damage: level } })}% damage`
  },
  'move.range': {
    spellId: 'move', name: 'Move range', maxLevel: MAX_MOVEMENT_SPELL_RANGE,
    level: u => u.move?.range ?? 1,
    apply: (u, level) => ({ ...u, move: { ...u.move, range: level } }),
    value: level => `Range ${level}`
  },
  'move.enemyTargeting': {
    spellId: 'move', name: 'Move enemies', maxLevel: 2,
    level: u => u.move?.enemyTargeting ? 2 : 1,
    apply: u => ({ ...u, move: { ...u.move, enemyTargeting: true } }),
    value: level => level === 1 ? 'Allies only' : 'Allies and enemies'
  },
  'swap.range': {
    spellId: 'swap', name: 'Swap range', maxLevel: MAX_MOVEMENT_SPELL_RANGE,
    level: u => u.swap?.range ?? 1,
    apply: (u, level) => ({ ...u, swap: { ...u.swap, range: level } }),
    value: level => `Range ${level}`
  },
  'swap.enemyTargeting': {
    spellId: 'swap', name: 'Swap enemies', maxLevel: 2,
    level: u => u.swap?.enemyTargeting ? 2 : 1,
    apply: u => ({ ...u, swap: { ...u.swap, enemyTargeting: true } }),
    value: level => level === 1 ? 'Allies only' : 'Allies and enemies'
  },
  'heal.healing': {
    spellId: 'heal', name: 'Heal strength', maxLevel: MAX_HEAL_LEVEL,
    level: u => u.heal?.healing ?? 1,
    apply: (u, level) => ({ ...u, heal: { ...u.heal, healing: level } }),
    value: level => `${getHealPercent({ heal: { healing: level } })}% healing`
  },
  'heal.targets': {
    spellId: 'heal', name: 'Heal targets', maxLevel: MAX_HEAL_TARGETS,
    level: u => u.heal?.targets ?? 1,
    apply: (u, level) => ({ ...u, heal: { ...u.heal, targets: level } }),
    value: level => `Up to ${level} targets`
  },
  'heal.range': {
    spellId: 'heal', name: 'Heal range', maxLevel: MAX_HEAL_RANGE,
    level: u => u.heal?.range ?? 1,
    apply: (u, level) => ({ ...u, heal: { ...u.heal, range: level } }),
    value: level => `Range ${level}`
  },
  'freeze.duration': {
    spellId: 'freeze', name: 'Freeze duration', maxLevel: MAX_FREEZE_DURATION,
    level: u => u.freeze?.duration ?? 1,
    apply: (u, level) => ({ ...u, freeze: { ...u.freeze, duration: level } }),
    value: level => `${level} frozen turn(s)`
  },
  'freeze.damage': {
    spellId: 'freeze', name: 'Freeze damage', maxLevel: MAX_FREEZE_DAMAGE_LEVEL,
    level: u => u.freeze?.damage ?? 1,
    apply: (u, level) => ({ ...u, freeze: { ...u.freeze, damage: level } }),
    value: level => `${getFreezeDamagePercent({ freeze: { damage: level } })}% damage per turn`
  },
  'shield.duration': {
    spellId: 'shield', name: 'Shield duration', maxLevel: MAX_SHIELD_DURATION,
    level: u => u.shield?.duration ?? 1,
    apply: (u, level) => ({ ...u, shield: { ...u.shield, duration: level } }),
    value: level => `${level} shielded turn(s)`
  },
  'shield.reduction': {
    spellId: 'shield', name: 'Shield strength', maxLevel: MAX_SHIELD_REDUCTION_LEVEL,
    level: u => u.shield?.reduction ?? 1,
    apply: (u, level) => ({ ...u, shield: { ...u.shield, reduction: level } }),
    value: level => `${getShieldReductionPercent({ shield: { reduction: level } })}% damage reduction`
  },
  'backstab.range': {
    spellId: 'backstab', name: 'Backstab range', maxLevel: MAX_MOVEMENT_SPELL_RANGE,
    level: u => u.backstab?.range ?? 1,
    apply: (u, level) => ({ ...u, backstab: { ...u.backstab, range: level } }),
    value: level => `Range ${level}`
  },
  'backstab.damage': {
    spellId: 'backstab', name: 'Backstab damage', maxLevel: DAMAGE_UPGRADE_RULES.backstab.maxLevel,
    level: u => u.backstab?.damage ?? 1,
    apply: (u, level) => ({ ...u, backstab: { ...u.backstab, damage: level } }),
    value: level => `${getSpellDamagePercent('backstab', { backstab: { damage: level } })}% attack damage`
  }
}

export function getSpellDamagePercent(spellId: DamageSpellId, upgrades: Readonly<SpellUpgrades>): number {
  const level = upgrades[spellId]?.damage ?? 1
  const rules = DAMAGE_UPGRADE_RULES[spellId]
  if (!Number.isInteger(level) || level < 1 || level > rules.maxLevel) {
    throw new Error(`Invalid ${spellId} damage upgrade level: ${level}`)
  }

  return rules.base + (level - 1) * rules.perLevel
}

export function getSpellRange(spellId: RangedSpellId, upgrades: Readonly<SpellUpgrades>): number {
  const range = upgrades[spellId]?.range ?? 1
  if (!Number.isInteger(range) || range < 1 || range > MAX_MOVEMENT_SPELL_RANGE) {
    throw new Error(`Invalid ${spellId} range: ${range}`)
  }
  return range
}

export function getHealPercent(upgrades: Readonly<SpellUpgrades>): number {
  const level = upgrades.heal?.healing ?? 1
  if (!Number.isInteger(level) || level < 1 || level > MAX_HEAL_LEVEL) {
    throw new Error(`Invalid heal healing level: ${level}`)
  }
  return level * 25
}

export function getHealTargetCount(upgrades: Readonly<SpellUpgrades>): number {
  const count = upgrades.heal?.targets ?? 1
  if (!Number.isInteger(count) || count < 1 || count > MAX_HEAL_TARGETS) {
    throw new Error(`Invalid heal target count: ${count}`)
  }
  return count
}

export function getHealRange(upgrades: Readonly<SpellUpgrades>): number {
  const range = upgrades.heal?.range ?? 1
  if (!Number.isInteger(range) || range < 1 || range > MAX_HEAL_RANGE) {
    throw new Error(`Invalid heal range: ${range}`)
  }
  return range
}

export function getFreezeDuration(upgrades: Readonly<SpellUpgrades>): number {
  const duration = upgrades.freeze?.duration ?? 1
  if (!Number.isInteger(duration) || duration < 1 || duration > MAX_FREEZE_DURATION) {
    throw new Error(`Invalid freeze duration: ${duration}`)
  }
  return duration
}

export function getFreezeDamagePercent(upgrades: Readonly<SpellUpgrades>): number {
  const level = upgrades.freeze?.damage ?? 1
  if (!Number.isInteger(level) || level < 1 || level > MAX_FREEZE_DAMAGE_LEVEL) {
    throw new Error(`Invalid freeze damage upgrade level: ${level}`)
  }
  return (level - 1) * FREEZE_DAMAGE_PER_LEVEL
}

export function getShieldDuration(upgrades: Readonly<SpellUpgrades>): number {
  const duration = upgrades.shield?.duration ?? 1
  if (!Number.isInteger(duration) || duration < 1 || duration > MAX_SHIELD_DURATION) {
    throw new Error(`Invalid shield duration: ${duration}`)
  }
  return duration
}

export function getShieldReductionPercent(upgrades: Readonly<SpellUpgrades>): number {
  const level = upgrades.shield?.reduction ?? 1
  if (!Number.isInteger(level) || level < 1 || level > MAX_SHIELD_REDUCTION_LEVEL) {
    throw new Error(`Invalid shield reduction level: ${level}`)
  }
  return level * 25
}
