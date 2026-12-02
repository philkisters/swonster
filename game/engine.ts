import { DEFAULT_GAME_CONFIG, getEnemyDefeatScore } from './config'
import { resolveCombat } from './combat'
import { advanceFrozenCells } from './freezing'
import { slideAndMerge } from './movement'
import { spawnNextMonster } from './spawning'
import { openScheduledShop } from './shop'
import { advanceShieldedCells } from './shielding'
import type { Direction, GameState, TurnResult } from './types'

export function executeTurn(state: GameState, direction: Direction): TurnResult {
  const config = state.config ?? DEFAULT_GAME_CONFIG
  if (state.gameOver || state.shop) {
    return { state, events: [], valid: false }
  }

  const movement = slideAndMerge(state, direction)
  const combat = resolveCombat({
    ...state,
    cells: movement.cells
  }, direction)
  const valid = movement.events.length > 0 || combat.hpChanged || combat.damagePrevented

  if (!valid) {
    return { state, events: [], valid: false }
  }

  const freeze = advanceFrozenCells(combat.cells)
  const frozenEnemyDeaths = freeze.deaths.filter(monster => monster.faction === 'enemy')
  const rewards = combat.enemyDefeats + frozenEnemyDeaths.length
  const unlockedEnemyTiers = movement.events.some(event =>
    !config.enemySpawnCurve
    && event.type === 'merge'
    && movement.cells[event.at]?.faction === 'player'
    && movement.cells[event.at]?.tier === config.enemyTierUnlockPlayerTier
  )
  const turn = state.turn + 1
  const stateAfterMovement: GameState = {
    ...state,
    cells: movement.cells,
    turn,
    score: state.score + movement.score,
    enemyTierUnlockTurn: state.enemyTierUnlockTurn ?? (unlockedEnemyTiers ? state.turn + 1 : null)
  }
  const stateAfterActiveAttacks: GameState = {
    ...stateAfterMovement,
    cells: combat.cellsAfterActiveAttacks
  }
  const nextState: GameState = {
    ...stateAfterMovement,
    cells: advanceShieldedCells(freeze.cells),
    score: stateAfterMovement.score + combat.enemyDefeatScore
      + frozenEnemyDeaths.reduce((score, monster) => score + getEnemyDefeatScore(monster.tier, config), 0),
    gold: state.gold + config.enemyDefeatReward.gold * rewards,
    xp: state.xp + config.enemyDefeatReward.xp * rewards
  }
  const shopState = openScheduledShop(nextState)
  if (shopState.shop) {
    const noFriendlyMonsters = !shopState.cells.some(monster => monster?.faction === 'player')
    return {
      state: noFriendlyMonsters
        ? { ...nextState, gameOver: true, gameOverReason: 'no-friendly-monsters' }
        : shopState,
      stateAfterMovement,
      stateAfterActiveAttacks,
      stateBeforeSpawn: nextState,
      events: [
        ...movement.events,
        ...combat.events,
        ...freeze.events,
        ...(noFriendlyMonsters ? [{ type: 'gameOver' as const, reason: 'no-friendly-monsters' as const }] : [])
      ],
      valid: true
    }
  }

  if (nextState.cells.every(monster => monster !== null)) {
    return {
      state: {
        ...nextState,
        gameOver: true,
        gameOverReason: 'board-full'
      },
      stateAfterMovement,
      stateAfterActiveAttacks,
      stateBeforeSpawn: nextState,
      events: [...movement.events, ...combat.events, ...freeze.events, { type: 'gameOver', reason: 'board-full' }],
      valid: true
    }
  }

  const spawn = spawnNextMonster(nextState)
  const { event: spawnEvent, ...spawnState } = spawn
  const stateAfterSpawn: GameState = {
    ...nextState,
    ...spawnState
  }
  const noFriendlyMonsters = !stateAfterSpawn.cells.some(monster => monster?.faction === 'player')
  return {
    state: noFriendlyMonsters
      ? { ...stateAfterSpawn, gameOver: true, gameOverReason: 'no-friendly-monsters' }
      : stateAfterSpawn,
    stateAfterMovement,
    stateAfterActiveAttacks,
    stateBeforeSpawn: nextState,
    events: [
      ...movement.events,
      ...combat.events,
      ...freeze.events,
      spawnEvent,
      ...(noFriendlyMonsters
        ? [{ type: 'gameOver' as const, reason: 'no-friendly-monsters' as const }]
        : [])
    ],
    valid: true
  }
}
