import { DEFAULT_RNG_SEED, SPELL_SLOT_COUNT } from './config'
import type { GameState } from './types'

type SpellSlotState = Pick<GameState, 'spellSlots' | 'spellRngSeed'>

const SPELL_SEED_OFFSET = 0x9e3779b9

export function createSpellSlots(seed = DEFAULT_RNG_SEED): SpellSlotState {
  return {
    spellSlots: Array(SPELL_SLOT_COUNT).fill(null),
    spellRngSeed: (seed ^ SPELL_SEED_OFFSET) >>> 0
  }
}
