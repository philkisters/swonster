import { z } from 'zod'
import { gameConfigSchema, persistedSpellIdSchema, spellIdSchema } from './configValidation'
import { SPELL_SLOT_COUNT } from './config'
import { DAMAGE_UPGRADE_RULES, FREEZE_DAMAGE_PER_LEVEL, MAX_FREEZE_DAMAGE_LEVEL, MAX_FREEZE_DURATION, MAX_HEAL_LEVEL, MAX_HEAL_RANGE, MAX_HEAL_TARGETS, MAX_MOVEMENT_SPELL_RANGE, MAX_SHIELD_DURATION, MAX_SHIELD_REDUCTION_LEVEL, UPGRADE_IDS } from './spellUpgrades'
import type { DamageSpellId } from './spellUpgrades'

const damageUpgradeSchema = (spellId: DamageSpellId) => z.object({
  damage: z.number().int().min(1).max(DAMAGE_UPGRADE_RULES[spellId].maxLevel)
})

const movementUpgradeSchema = z.object({
  enemyTargeting: z.boolean().optional(),
  range: z.number().int().min(1).max(MAX_MOVEMENT_SPELL_RANGE).optional()
})

const spawnEntrySchema = z.object({
  kind: z.enum(['friend', 'enemy', 'boss']),
  typeId: z.string(),
  tier: z.number().int().positive(),
})

const monsterSchema = z.object({
  id: z.string(),
  faction: z.enum(['player', 'enemy', 'neutral']),
  typeId: z.string(),
  tier: z.number().int().positive(),
  hp: z.number(),
  maxHp: z.number(),
  atk: z.number(),
  movable: z.boolean(),
  isBoss: z.boolean().optional(),
  frozenTurns: z.number().int().positive().optional(),
  frozenDamagePercent: z.number().positive()
    .max((MAX_FREEZE_DAMAGE_LEVEL - 1) * FREEZE_DAMAGE_PER_LEVEL)
    .refine(percent => Number.isInteger(percent / FREEZE_DAMAGE_PER_LEVEL)).optional(),
  shieldTurns: z.number().int().min(1).max(MAX_SHIELD_DURATION).optional(),
  shieldReductionPercent: z.number().int().min(25).max(100).multipleOf(25).optional(),
}).refine(monster => (monster.shieldTurns === undefined) === (monster.shieldReductionPercent === undefined))

export const persistedGameStateSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  cells: z.array(monsterSchema.nullable()),
  turn: z.number().int().nonnegative(),
  turnModel: z.literal('active').optional(),
  score: z.number(),
  gold: z.number(),
  xp: z.number(),
  enemyTierUnlockTurn: z.number().int().nonnegative().nullable(),
  spawnQueue: z.array(spawnEntrySchema),
  rngSeed: z.number().int(),
  spellSlots: z.array(persistedSpellIdSchema.nullable()).transform((slots) => {
    const bank = slots.length > SPELL_SLOT_COUNT
      ? slots.filter(slot => slot !== null).slice(0, SPELL_SLOT_COUNT)
      : slots
    return [...bank, ...Array<null>(SPELL_SLOT_COUNT - bank.length).fill(null)]
  }),
  spellRngSeed: z.number().int(),
  spellOfferPurchases: z.partialRecord(spellIdSchema, z.number().int().nonnegative()).default({}),
  spellUpgrades: z.object({
    fireball: damageUpgradeSchema('fireball').optional(),
    fireballBarrage: damageUpgradeSchema('fireballBarrage').optional(),
    move: movementUpgradeSchema.optional(),
    swap: movementUpgradeSchema.optional(),
    heal: z.object({
      healing: z.number().int().min(1).max(MAX_HEAL_LEVEL).optional(),
      targets: z.number().int().min(1).max(MAX_HEAL_TARGETS).optional(),
      range: z.number().int().min(1).max(MAX_HEAL_RANGE).optional()
    }).optional(),
    freeze: z.object({
      duration: z.number().int().min(1).max(MAX_FREEZE_DURATION).optional(),
      damage: z.number().int().min(1).max(MAX_FREEZE_DAMAGE_LEVEL).optional()
    }).optional(),
    shield: z.object({
      duration: z.number().int().min(1).max(MAX_SHIELD_DURATION).optional(),
      reduction: z.number().int().min(1).max(MAX_SHIELD_REDUCTION_LEVEL).optional()
    }).optional(),
    backstab: z.object({
      range: z.number().int().min(1).max(MAX_MOVEMENT_SPELL_RANGE).optional(),
      damage: z.number().int().min(1).max(DAMAGE_UPGRADE_RULES.backstab.maxLevel).optional()
    }).optional()
  }).default({}),
  shop: z.object({
    upgrades: z.array(z.enum(UPGRADE_IDS)).max(2).refine(ids => new Set(ids).size === ids.length),
    spells: z.array(persistedSpellIdSchema.nullable()).max(4)
      .refine(ids => new Set(ids.filter(id => id !== null)).size === ids.filter(id => id !== null).length),
    upgradePurchased: z.boolean(),
    purchasedUpgrade: z.enum(UPGRADE_IDS).optional()
  }).refine(shop => shop.purchasedUpgrade === undefined
    || (shop.upgradePurchased && shop.upgrades.includes(shop.purchasedUpgrade)),
  'The purchased upgrade must be an offered upgrade.').nullable().default(null),
  lastShopTurn: z.number().int().nonnegative().nullable().default(null),
  gameOver: z.boolean(),
  gameOverReason: z.enum(['board-full', 'no-friendly-monsters']).optional(),
})

export const gameStateSchema = persistedGameStateSchema.extend({
  config: gameConfigSchema
}).refine(state =>
  state.cells.length === state.width * state.height
  && state.width === state.config.boardWidth
  && state.height === state.config.boardHeight,
'The saved board does not match its configuration.')

export const spawnHistorySchema = z.array(z.union([spawnEntrySchema, z.object({ kind: z.literal('shop') })])).max(7)
