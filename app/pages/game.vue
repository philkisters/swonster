<template>
  <div class="game-shell">
    <GameHeader
      v-if="gameReady"
      :score="state.score"
      :gold="state.gold"
      :xp="state.xp"
      :inert="!!state.shop"
      @end-game="returnToMenu"
    />
    <p v-if="trackingError" class="game-tracking-error" role="alert">{{ trackingError }}</p>
    <p v-if="configError" class="game-tracking-error" role="alert">{{ configError }}</p>
    <button v-if="configError" type="button" @click="router.push('/')">Go to Main Menu</button>
    <MenuLoading v-if="!gameReady && !configError && !archivedResume" text="Loading game configuration..." :size="8" />

    <section
      v-if="archivedResume"
      class="game-config-warning"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="archived-config-title"
    >
      <h2 id="archived-config-title">Out-of-date configuration</h2>
      <p>
        The resumed game uses an out-of-date configuration. You can continue playing, but the results will not be visible in the highscore list.
      </p>
      <div class="game-config-warning-actions">
        <button type="button" @click="returnToMenu">Return to menu</button>
        <button type="button" @click="continueArchivedGame">Continue anyway</button>
      </div>
    </section>

    <section
      v-if="gameReady"
      class="play-area"
      aria-label="Game"
    >
      <div class="game-board-column" @keydown="onShopKeydown">
        <GameSpawnTimeline
          :history="spawnHistory"
          :queue="state.spawnQueue"
          :turn="state.turn"
          :config="state.config"
          :last-shop-turn="state.lastShopTurn"
          :shop="!!state.shop"
          :game-over="state.gameOver"
          :game-over-reason="state.gameOverReason"
        />

        <div class="game-board-wrapper">
          <GameBoard
            class="game-board-underlay"
            :state="state"
            :attack-animations="attackAnimations"
            :merge-animations="mergeAnimations"
            :spawn-animation-id="spawnAnimationId"
            :targeting="levelTargeting ?? targeting"
            :spell-effect="spellEffect"
            :health-popups="healthPopups"
            :inert="!!state.shop || state.gameOver"
            @pick="pickOnBoard"
            @spell-effect-done="finishSpellEffect"
            @health-popup-done="finishHealthPopup"
            @merge-animations-done="finishMergeAnimations"
            @attack-animations-done="finishAttackAnimations"
            @spawn-animation-done="finishSpawnAnimation"
            @move="moveWhenReady"
          />
          <GameShop
            v-if="shopVisible && state.shop"
            :state="state"
            :shop="state.shop"
            :error="trackingError"
            @upgrade="shopAction({ type: 'shop-upgrade', upgradeId: $event })"
            @buy="shopAction({ type: 'shop-buy', offer: $event })"
            @leave="trackingError ? returnToMenu() : shopAction({ type: 'shop-leave' })"
          />
          <GameTutorial v-if="showTutorial" @close="showTutorial = false" />
          <section
            v-if="state.gameOver"
            class="game-over-overlay"
            :aria-labelledby="showChallengeForm ? 'challenge-create-title' : 'game-over-title'"
          >
            <template v-if="!showChallengeForm">
              <h2 id="game-over-title">Game over</h2>
              <p>
                {{ state.gameOverReason === 'no-friendly-monsters'
                  ? 'No friendly monsters remain.'
                  : 'There is no room for the next monster.' }}
              </p>
              <div class="game-over-score">
                <span>Score</span>
                <strong>{{ state.score }}</strong>
              </div>
              <p v-if="challengeResultExcluded" role="status">This challenge was closed before you finished, so this score does not count towards it.</p>
              <template v-if="challengeId">
                <p v-if="challengeNewHighScore" class="game-over-personal-best" role="status">New challenge high score!</p>
                <p v-if="challengeResultsLoading" role="status">Loading challenge results...</p>
                <p v-else-if="challengeResult" class="game-over-placement">
                  Challenge placement: <strong>{{ challengePlacement === null ? 'Not ranked' : `#${challengePlacement}` }}</strong>
                </p>
                <p v-if="challengeResultsError" role="alert">{{ challengeResultsError }}</p>
                <button v-if="challengeResultsError && !cheatsEnabled" type="button" class="game-over-menu" @click="loadChallengeResults">Retry loading results</button>
                <button v-if="canRetryChallenge" type="button" class="game-over-restart" :disabled="retryingChallenge" @click="retryChallenge">
                  {{ retryingChallenge ? 'Starting...' : 'Retry Challenge' }}
                </button>
                <button type="button" class="game-over-menu" :disabled="retryingChallenge" @click="returnToMenu">Main Menu</button>
                <button type="button" class="game-over-menu" :disabled="retryingChallenge" @click="openChallenge">Go to Challenge</button>
              </template>
              <template v-else>
                <button v-if="canCreateChallenge" type="button" class="game-over-restart" @click="showChallengeForm = true">
                  Create Challenge
                </button>
                <button type="button" class="game-over-restart" @click="restartGame">
                  New Game
                </button>
                <button type="button" class="game-over-menu" @click="returnToMenu">
                  Go to Main Menu
                </button>
              </template>
              <p v-if="challengeError" role="alert">{{ challengeError }}</p>
            </template>
            <form v-else class="game-challenge-create" @submit.prevent="createChallenge">
              <h2 id="challenge-create-title">Create Challenge</h2>
              <label for="challenge-name">Challenge name</label>
              <input id="challenge-name" v-model="challengeName" type="text" maxlength="60" required placeholder="Name your challenge" :disabled="creatingChallenge || !!createdChallenge">
              <label for="challenge-attempts">
                Attempts per player: <output for="challenge-attempts">{{ challengeAttempts === 0 ? 'Unlimited' : challengeAttempts }}</output>
              </label>
              <input
                id="challenge-attempts"
                v-model.number="challengeAttempts"
                type="range"
                min="0"
                max="5"
                step="1"
                :aria-valuetext="challengeAttempts === 0 ? 'Unlimited' : `${challengeAttempts} attempts`"
                :disabled="creatingChallenge || !!createdChallenge"
              >
              <div class="game-challenge-range-labels" aria-hidden="true"><span>Unlimited</span><span>5</span></div>
              <p v-if="challengeError" role="alert">{{ challengeError }}</p>
              <div class="game-challenge-actions">
                <button type="button" class="game-over-menu" :disabled="creatingChallenge" @click="cancelChallengeCreation">Cancel</button>
                <button type="submit" class="game-over-restart" :disabled="creatingChallenge">
                  {{ createdChallenge ? 'Open challenge' : creatingChallenge ? 'Creating...' : 'Create Challenge' }}
                </button>
              </div>
            </form>
          </section>
        </div>
        <GameSpellBar
          :cards="spellCards"
          :targeting="targeting"
          :shop-sale-prices="shopSalePrices"
          :disabled="showTutorial || state.gameOver || !!trackingError || (!!state.shop && isAnimating)"
          @select="selectSpellCard"
          @cancel="cancelSpell"
          @confirm="confirmSpell"
          @sell="shopAction({ type: 'shop-sell', slot: $event })"
        />
        <LazyGameCheatMenu
          v-if="cheatsEnabled"
          :level-tool="levelTool"
          :spell-upgrades="state.spellUpgrades"
          :disabled="showTutorial || state.gameOver || !!state.shop"
          :inert="!!state.shop"
          @gold="giveGold"
          @spell="giveSpell"
          @level-tool="pickLevelTool"
        />
        <section
          v-if="!state.gameOver && state.cells.every(monster => monster !== null)"
          class="game-over-card"
          role="status"
          aria-live="polite"
        >
          <div>
            <h2>Board full</h2>
            <p>
              Make room with your next move or a spell, or start a new game.
            </p>
          </div>
          <button
            type="button"
            class="game-over-restart"
            @click="restartGame"
          >
            New game
          </button>
        </section>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { Target } from '../../game/targeting'
import { getSpellSalePrice } from '../../game/shop'
import type { Direction, GameState, TimelineEntry } from '../../game/types'
import type { AvailableConfig } from '../../game/configValidation'
import { areCheatsEnabled } from '~/composables/useCheats'
import type { LevelTool } from '~/composables/useCheats'
import { ArchivedConfigError, MissingConfigError } from '~/composables/useGameTracking'

const showTutorial = ref(true)
const gameReady = ref(false)
const configError = ref('')
const archivedResume = ref(false)
let pendingResume: { state: GameState, history: TimelineEntry[] } | undefined
let selectedConfig: AvailableConfig | undefined
const {
  error: trackingError,
  challengeResultExcluded,
  challengeNewHighScore,
  connect,
  begin,
  record,
  end,
  loadConfig,
  loadActiveGame,
  finishedGameId,
} = useGameTracking({ saveGames: !areCheatsEnabled() })
const challenges = useChallenges()
const challengeId = ref('')
type ChallengeResult = Awaited<ReturnType<typeof challenges.load>>
const challengeResult = ref<ChallengeResult | null>(null)
const challengeResultsLoading = ref(false)
const challengeResultsError = ref('')
const retryingChallenge = ref(false)
let challengeResultsRequest = 0
const showChallengeForm = ref(false)
const challengeName = ref('')
const challengeAttempts = ref(0)
const creatingChallenge = ref(false)
const createdChallenge = ref('')
const challengeError = ref('')
const canCreateChallenge = computed(() => route.query.offline !== '1' && !cheatsEnabled)
const challengePlayer = computed(() => challengeResult.value?.participants.find(player => player.id === challenges.playerId()))
const challengePlacement = computed(() => {
  const index = challengeResult.value?.participants.filter(player => player.highScore !== null)
    .findIndex(player => player.id === challenges.playerId()) ?? -1
  return index < 0 ? null : index + 1
})
const canRetryChallenge = computed(() => {
  const result = challengeResult.value
  return !!result && !!challengePlayer.value && !result.challenge.closed
    && (result.challenge.maxAttempts === null || challengePlayer.value.attempts < result.challenge.maxAttempts)
})

const {
  state,
  spawnHistory,
  attackAnimations,
  mergeAnimations,
  spawnAnimationId,
  spellEffect,
  healthPopups,
  isAnimating,
  move,
  cast,
  shopAction,
  patch,
  restart,
  restore,
  finishMergeAnimations,
  finishAttackAnimations,
  finishSpawnAnimation,
  finishSpellEffect,
  finishHealthPopup
} = useGame(record)

const shopVisible = computed(() => !!state.value.shop && !isAnimating.value)
const shopSalePrices = computed(() => shopVisible.value
  ? state.value.spellSlots.map(spell => spell ? getSpellSalePrice(spell, state.value) : null)
  : undefined)

const {
  cards: spellCards,
  targeting,
  select: selectSpell,
  pick: pickTarget,
  cancel: cancelSpell,
  confirm: confirmSpell
} = useSpellCasting(state, computed(() => isAnimating.value || !!state.value.shop), cast)

const {
  enabled: cheatsEnabled,
  levelTool,
  levelTargeting,
  giveGold,
  giveSpell,
  toggleLevelTool,
  stopLevelTool,
  changeLevel
} = useCheats(state, patch)

watch(trackingError, (message) => {
  if (message) cancelSpell()
})

watch(() => state.value.gameOver, (gameOver) => {
  if (gameOver && challengeId.value) void loadChallengeResults()
})
onBeforeUnmount(() => { challengeResultsRequest++ })

watch(() => state.value.shop, (shop) => {
  if (shop) {
    cancelSpell()
    stopLevelTool()
  }
})

function onShopKeydown(event: KeyboardEvent) {
  if (state.value.shop) event.stopPropagation()
}

function moveWhenReady(direction: Direction) {
  if (gameReady.value && !trackingError.value && !showTutorial.value && !targeting.value && !levelTool.value && !state.value.shop) move(direction)
}

function pickOnBoard(target: Target) {
  if (levelTool.value) {
    changeLevel(target)
  } else {
    pickTarget(target)
  }
}

function selectSpellCard(slot: number) {
  stopLevelTool()
  selectSpell(slot)
}

function pickLevelTool(tool: LevelTool) {
  cancelSpell()
  toggleLevelTool(tool)
}

function cancelTargeting() {
  cancelSpell()
  stopLevelTool()
}

async function restartGame() {
  try {
    if (selectedConfig) selectedConfig = await loadConfig(selectedConfig.id)
    await end()
    cancelTargeting()
    const seed = restart()
    if (selectedConfig) await begin(seed, selectedConfig, state.value, spawnHistory.value)
    challengeId.value = ''
    showChallengeForm.value = false
    createdChallenge.value = ''
    challengeError.value = ''
  } catch (cause) {
    console.error('Could not start a new game.', cause)
    if (!(cause instanceof ArchivedConfigError)) gameReady.value = false
    configError.value = cause instanceof ArchivedConfigError
      ? cause.message
      : 'Could not start a new game. Return to the menu and try again.'
  }
}

async function createChallenge() {
  if (creatingChallenge.value) return
  creatingChallenge.value = true
  challengeError.value = ''
  try {
    if (!createdChallenge.value) {
      await end()
      const gameId = finishedGameId()
      if (!gameId) throw new Error('The finished game has not been saved.')
      createdChallenge.value = await challenges.create(gameId, challengeName.value, challengeAttempts.value === 0 ? null : challengeAttempts.value)
    }
    const navigationFailure = await router.push({ path: '/challenges', query: { code: createdChallenge.value } })
    if (navigationFailure) throw navigationFailure
  } catch (cause) {
    console.error('Could not create challenge.', cause)
    challengeError.value = createdChallenge.value
      ? 'Challenge created, but its leaderboard could not be opened. Please try again.'
      : cause instanceof Error ? cause.message : 'Could not create challenge. Please try again.'
  } finally {
    creatingChallenge.value = false
  }
}

function cancelChallengeCreation() {
  showChallengeForm.value = false
  challengeError.value = ''
}

async function loadChallengeResults() {
  const request = ++challengeResultsRequest
  challengeResult.value = null
  challengeResultsError.value = ''
  if (cheatsEnabled) {
    challengeResultsError.value = 'Challenge results cannot be saved while cheats are enabled.'
    return
  }
  challengeResultsLoading.value = true
  try {
    await end()
    const result = await challenges.load(challengeId.value)
    if (!result.participants.some(player => player.id === challenges.playerId())) {
      throw new Error('Your challenge entry could not be found.')
    }
    if (request === challengeResultsRequest) challengeResult.value = result
  } catch (cause) {
    console.error('Could not load challenge results.', cause)
    if (request === challengeResultsRequest) {
      challengeResultsError.value = 'Could not load your challenge results. Please try again.'
    }
  } finally {
    if (request === challengeResultsRequest) challengeResultsLoading.value = false
  }
}

async function retryChallenge() {
  if (!canRetryChallenge.value || retryingChallenge.value) return
  retryingChallenge.value = true
  challengeError.value = ''
  let started = false
  try {
    await end()
    await challenges.start(challengeId.value)
    started = true
    const saved = await loadActiveGame()
    if (!saved || saved.challengeId !== challengeId.value) {
      throw new Error('The challenge attempt could not be loaded.')
    }
    if (saved.usesArchivedConfig) throw new ArchivedConfigError()
    selectedConfig = saved.config
    challengeResult.value = null
    cancelTargeting()
    restore(saved.state, saved.history)
    showTutorial.value = false
  } catch (cause) {
    console.error('Could not retry the challenge.', cause)
    challengeError.value = started
      ? 'The attempt started, but could not be loaded. Go to the main menu to resume it.'
      : cause instanceof Error ? cause.message : 'Could not retry the challenge. Please try again.'
  } finally {
    retryingChallenge.value = false
  }
}

async function openChallenge() {
  try {
    await end()
    await router.push({ path: '/challenges', query: { code: challengeId.value } })
  } catch (cause) {
    console.error('Could not save the challenge game.', cause)
    challengeError.value = 'Could not save your score. Return to the menu and resume the last saved state.'
  }
}

async function returnToMenu() {
  try {
    await end()
  } catch (cause) {
    console.error('Could not save the game before returning to the menu.', cause)
  }
  cancelSpell()
  await router.push('/')
}

function continueArchivedGame() {
  if (!pendingResume) return
  restore(pendingResume.state, pendingResume.history)
  pendingResume = undefined
  archivedResume.value = false
  showTutorial.value = false
  gameReady.value = true
}

onMounted(async () => {
  try {
    if (route.query.offline === '1') {
      restart()
      gameReady.value = true
      return
    }
    await connect()
    if (route.query.resume === '1') {
      const saved = await loadActiveGame()
      if (!saved) throw new Error('No active game is available.')
      selectedConfig = saved.config
      challengeId.value = saved.challengeId ?? ''
      if (saved.usesArchivedConfig) {
        pendingResume = { state: saved.state, history: saved.history }
        archivedResume.value = true
        return
      }
      restore(saved.state, saved.history)
      showTutorial.value = false
      gameReady.value = true
      return
    }
    if (typeof route.query.config !== 'string' || !route.query.config) {
      throw new Error('No game configuration selected.')
    }
    selectedConfig = await loadConfig(route.query.config)
    const seed = restart(selectedConfig.rules)
    await begin(seed, selectedConfig, state.value, spawnHistory.value)
    gameReady.value = true
  } catch (cause) {
    console.error('Could not start the game.', cause)
    configError.value = cause instanceof ArchivedConfigError
      ? cause.message
      : cause instanceof MissingConfigError
        ? cause.message
        : 'Could not load the configuration or start the game. Return to the menu and try again.'
  }
})
const router = useRouter()
const route = useRoute()
useGameInput(moveWhenReady, cancelTargeting)
</script>

<style>
.game-tracking-error {
  margin: 0;
  color: var(--game-damage-text);
}

.game-challenge-create {
  display: grid;
  gap: 0.35rem;
  width: min(100%, 16rem);
}

.game-challenge-create h2 {
  font-size: clamp(1.25rem, 5vw, 1.6rem);
}

.game-challenge-create input[type="text"] {
  padding: 0.3rem;
  border: 1px solid var(--ui-border);
  border-radius: 0.4rem;
}

.game-challenge-create input[type="range"] {
  width: 100%;
  accent-color: var(--game-accent-strong);
}

.game-challenge-range-labels {
  display: flex;
  justify-content: space-between;
  color: var(--ui-text-muted);
  font-size: 0.8rem;
}

.game-challenge-actions {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.5rem;
}

.game-challenge-actions button {
  padding: 0.5rem;
}

.game-challenge-create button:disabled {
  opacity: 0.6;
  cursor: wait;
}

.game-config-warning {
  display: grid;
  gap: 1rem;
  width: min(100% - 2rem, 32rem);
  margin: 10vh auto 0;
  padding: 1.5rem;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  background: var(--ui-bg-elevated);
}

.game-config-warning h2,
.game-config-warning p {
  margin: 0;
}

.game-config-warning-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.game-board-column {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
}

.game-board-wrapper {
  position: relative;
}

.game-board-underlay {
  position: relative;
  z-index: 0;
}

.eyebrow {
  margin: 0 0 0.6rem;
  color: var(--game-accent-text);
  font-size: 0.72rem;
  font-weight: 850;
  letter-spacing: 0.16em;
}

.game-over-overlay {
  position: absolute;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: safe center;
  gap: 0.75rem;
  padding: 1.25rem;
  border-radius: 1.5rem;
  background: var(--ui-bg);
  inset: 0;
  overflow-y: auto;
  text-align: center;
}

.game-over-overlay h2 {
  margin: 0;
  font-size: clamp(1.5rem, 5vw, 2.25rem);
  font-weight: 850;
}

.game-over-overlay p {
  margin: 0;
  color: var(--ui-text-muted);
  font-size: 0.9rem;
}

.game-over-score {
  display: flex;
  flex-direction: column;
  color: var(--game-accent-text);
  font-size: 0.8rem;
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.game-over-score strong {
  color: var(--ui-text-highlighted);
  font-size: clamp(2.5rem, 10vw, 4rem);
  letter-spacing: -0.04em;
  line-height: 1.1;
}

.game-over-overlay .game-over-personal-best {
  color: var(--game-accent-text);
  font-weight: 850;
}

.game-over-overlay .game-over-placement strong {
  color: var(--ui-text-highlighted);
}

.game-over-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem 1.15rem;
  border: 1px solid var(--ui-border);
  border-radius: 1rem;
  background: var(--ui-bg-elevated);
  box-shadow: 0 0.5rem 1.5rem rgb(40 50 32 / 5%);
}

.game-over-card h2 {
  margin: 0;
  font-size: 1rem;
  font-weight: 800;
}

.game-over-card p {
  margin: 0.25rem 0 0;
  color: var(--ui-text-muted);
  font-size: 0.85rem;
}

.game-over-restart {
  flex: 0 0 auto;
  padding: 0.65rem 0.9rem;
  border: 0;
  border-radius: 0.7rem;
  background: var(--game-accent-strong);
  color: var(--ui-text-inverted);
  font-weight: 750;
  cursor: pointer;
}

.game-over-restart:hover {
  filter: brightness(0.9);
}

.game-over-menu {
  padding: 0.65rem 0.9rem;
  border: 1px solid var(--ui-border);
  border-radius: 0.7rem;
  background: var(--ui-bg-elevated);
  color: var(--ui-text-highlighted);
  font-weight: 750;
  cursor: pointer;
}

.game-over-menu:hover {
  background: var(--ui-bg-muted);
}

.game-help {
  display: grid;
  gap: 0.75rem;
}

.control-card {
  display: flex;
  align-items: flex-start;
  gap: 0.85rem;
  padding: 1rem;
  border: 1px solid var(--ui-border);
  border-radius: 1rem;
  background: var(--ui-bg-elevated);
}

.control-icon {
  display: grid;
  width: 2rem;
  height: 2rem;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 0.65rem;
  background: var(--ui-bg-muted);
  color: var(--game-accent-text);
  font-size: 1.2rem;
  font-weight: 800;
}

.control-card h2 {
  margin: 0;
  font-size: 0.86rem;
  font-weight: 800;
}

.control-card p {
  margin: 0.3rem 0 0;
  color: var(--ui-text-muted);
  font-size: 0.78rem;
  line-height: 1.45;
}

.game-footer {
  display: grid;
  grid-template-columns: repeat(2, max-content);
  gap: 0.75rem 1.25rem;
  color: var(--ui-text-muted);
  font-size: 0.78rem;
  font-weight: 650;
}

.game-footer span {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
}

.legend-dot {
  width: 0.55rem;
  height: 0.55rem;
  border-radius: 50%;
}

.legend-dot--player {
  background: var(--game-accent-strong);
}

.legend-dot--enemy {
  background: var(--game-enemy-strong);
}

.merge-note {
  grid-column: 1 / -1;
  font-weight: 500;
}

@media (max-width: 480px) {
  .game-tutorial-overlay,
  .game-over-overlay {
    border-radius: 1rem;
  }

  .game-help {
    gap: 0.5rem;
  }

  .control-card {
    gap: 0.55rem;
    padding: 0.7rem;
  }

  .game-footer {
    gap: 0.6rem 1rem;
  }
}
</style>
