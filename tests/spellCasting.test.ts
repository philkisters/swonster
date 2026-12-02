import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSpellCasting } from '../app/composables/useSpellCasting'
import { createInitialState } from '../game/initialState'
import type { Target } from '../game/targeting'

const cell = (index: number): Target => ({ shape: 'cell', index })

function stubReactivity() {
  vi.stubGlobal('ref', (value: unknown) => ({ value }))
  vi.stubGlobal('computed', (get: () => unknown) => ({ get value() { return get() } }))
  vi.stubGlobal('watch', vi.fn())
}

afterEach(() => vi.unstubAllGlobals())

describe('optional spell targeting', () => {
  it('lets the player confirm fewer targets or cast automatically at the maximum', () => {
    stubReactivity()
    const game = createInitialState(42)
    const monster = game.cells.find(piece => piece?.faction === 'player')!
    game.cells = Array(game.width * game.height).fill(null)
    game.cells[0] = { ...monster, id: 'one', hp: 1 }
    game.cells[1] = { ...monster, id: 'two', hp: 1 }
    game.cells[2] = { ...monster, id: 'three', hp: 1 }
    game.gold = 100
    game.spellSlots = ['heal', null, null, null]
    game.spellUpgrades = { heal: { targets: 3, range: 2 } }
    const state = ref(game)
    const cast = vi.fn()
    const casting = useSpellCasting(state, ref(false), cast)

    casting.select(0)
    expect(casting.targeting.value?.canConfirm).toBe(false)
    casting.confirm()
    expect(cast).not.toHaveBeenCalled()
    casting.pick(cell(0))
    expect(casting.targeting.value?.canConfirm).toBe(true)
    casting.confirm()
    expect(cast).toHaveBeenLastCalledWith(0, [cell(0)])
    expect(casting.targeting.value).toBeNull()

    casting.select(0)
    casting.pick(cell(0))
    casting.pick(cell(1))
    expect(casting.targeting.value?.chosen).toEqual([cell(0), cell(1)])
    casting.pick(cell(1))
    expect(casting.targeting.value?.chosen).toEqual([cell(0)])
    casting.pick(cell(1))
    casting.pick(cell(2))
    expect(cast).toHaveBeenLastCalledWith(0, [cell(0), cell(1), cell(2)])
    expect(casting.targeting.value).toBeNull()
  })

  it('allows confirming when fewer wounded monsters exist than the maximum', () => {
    stubReactivity()
    const game = createInitialState(42)
    const monster = game.cells.find(piece => piece?.faction === 'player')!
    game.cells = Array(game.width * game.height).fill(null)
    game.cells[0] = { ...monster, hp: 1 }
    game.gold = 100
    game.spellSlots = ['heal', null, null, null]
    game.spellUpgrades = { heal: { targets: 3 } }
    const cast = vi.fn()
    const casting = useSpellCasting(ref(game), ref(false), cast)

    expect(casting.cards.value[0]?.status).toBe('ready')
    casting.select(0)
    casting.pick(cell(0))
    expect(casting.targeting.value?.options).toEqual([])
    expect(casting.targeting.value?.canConfirm).toBe(true)
    casting.confirm()
    expect(cast).toHaveBeenCalledWith(0, [cell(0)])
  })

  it('shows the first target as the range origin throughout selection', () => {
    stubReactivity()
    const game = createInitialState(42)
    const monster = game.cells.find(piece => piece?.faction === 'player')!
    game.cells = Array(game.width * game.height).fill(null)
    for (const index of [0, 1, 2, 5]) {
      game.cells[index] = { ...monster, id: `ally-${index}`, hp: 1 }
    }
    game.gold = 100
    game.spellSlots = ['heal', null, null, null]
    game.spellUpgrades = { heal: { targets: 3 } }
    const cast = vi.fn()
    const casting = useSpellCasting(ref(game), ref(false), cast)

    casting.select(0)
    expect(casting.targeting.value?.options).toContainEqual(cell(2))
    casting.pick(cell(0))
    expect(casting.targeting.value?.range).toEqual({ origin: 0, distance: 1 })
    expect(casting.targeting.value?.options).toEqual([cell(1), cell(5)])
    casting.pick(cell(1))
    expect(casting.targeting.value?.range).toEqual({ origin: 0, distance: 1 })
    casting.pick(cell(2))
    expect(cast).not.toHaveBeenCalled()
    expect(casting.targeting.value?.chosen).toEqual([cell(0), cell(1)])
    casting.pick(cell(0))
    expect(casting.targeting.value?.range).toBeUndefined()
    casting.pick(cell(2))
    expect(casting.targeting.value?.range).toEqual({ origin: 2, distance: 1 })
  })
})
