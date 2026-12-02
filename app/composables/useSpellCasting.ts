import type { DeepReadonly, Ref } from 'vue'
import { getSpellDescription, getSpellTargets, SPELLS } from '../../game/spells'
import type { SpellDefinition } from '../../game/spells'
import { getTargetOptions, hasTargets, isSameTarget, isValidSelection } from '../../game/targeting'
import type { Target, TargetStep } from '../../game/targeting'
import type { GameState, SpellId } from '../../game/types'

export interface SpellCard {
  spellId: SpellId
  spell: SpellDefinition
  description: string
  targets: TargetStep[]
  status: 'ready' | 'no-target'
}

export interface SpellTargeting {
  slot: number
  prompt: string
  step: number
  stepCount: number
  options: Target[]
  chosen: Target[]
  canConfirm: boolean
  range?: { origin: number, distance: number }
}

/**
 * Drives casting a banked spell: the player selects a card, picks one target per step,
 * and the spell is cast when the last target is chosen or optional picks are confirmed.
 */
export function useSpellCasting(
  state: Readonly<Ref<DeepReadonly<GameState>>>,
  locked: Readonly<Ref<boolean>>,
  cast: (slot: number, targets: Target[]) => void
) {
  const activeSlot = ref<number | null>(null)
  const chosen = ref<Target[]>([])
  let queuedSlot: number | null = null

  const cards = computed(() => state.value.spellSlots.map((spellId): SpellCard | null => {
    if (!spellId) return null

    const spell = SPELLS[spellId]
    const targets = getSpellTargets(spellId, state.value.spellUpgrades)
    const status = hasTargets(state.value, targets) ? 'ready' : 'no-target'

    return { spellId, spell, targets, description: getSpellDescription(spellId, state.value.spellUpgrades), status }
  }))

  const targeting = computed((): SpellTargeting | null => {
    const slot = activeSlot.value
    const card = slot === null ? undefined : cards.value[slot]
    const step = card?.targets[chosen.value.length]
    if (slot === null || !card || !step) return null

    const origin = step.range && chosen.value[step.range.fromStep]
    return {
      slot,
      prompt: step.prompt,
      step: chosen.value.length + 1,
      stepCount: card.targets.length,
      options: getTargetOptions(state.value, card.targets, chosen.value),
      chosen: chosen.value,
      canConfirm: isValidSelection(state.value, card.targets, chosen.value),
      ...(step.range && origin?.shape === 'cell'
        ? { range: { origin: origin.index, distance: step.range.distance } }
        : {})
    }
  })

  watch(locked, (isLocked) => {
    if (isLocked || queuedSlot === null) return

    const slot = queuedSlot
    queuedSlot = null
    select(slot)
  })

  function select(slot: number) {
    if (activeSlot.value === slot) {
      cancel()
    } else if (locked.value) {
      queuedSlot = slot
    } else if (cards.value[slot]?.status === 'ready') {
      activeSlot.value = slot
      chosen.value = []
    }
  }

  function pick(target: Target) {
    const current = targeting.value
    if (!current) return

    const pickedAt = current.chosen.findIndex(other => isSameTarget(other, target))
    if (pickedAt !== -1) {
      chosen.value = current.chosen.slice(0, pickedAt)
      return
    }
    if (!current.options.some(option => isSameTarget(option, target))) return

    const targets = [...current.chosen, target]
    if (current.step < current.stepCount) {
      chosen.value = targets
      return
    }

    cancel()
    cast(current.slot, targets)
  }

  function cancel() {
    activeSlot.value = null
    chosen.value = []
    queuedSlot = null
  }

  function confirm() {
    const current = targeting.value
    if (locked.value || !current?.canConfirm) return

    cancel()
    cast(current.slot, current.chosen)
  }

  return { cards, targeting, select, pick, cancel, confirm }
}
