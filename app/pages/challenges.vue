<template>
  <section class="game-challenges" aria-label="Challenges">
    <header v-if="!route.query.code" class="game-challenge-header">
      <button type="button" aria-label="Back to menu" @click="router.push('/')"><UIcon name="i-lucide-chevron-left" /></button>
      <GameLogo />
      <h1 id="challenges-title">Challenges</h1>
    </header>
    <button v-else type="button" class="game-challenge-back" @click="closeDetail">
      <UIcon name="i-lucide-arrow-left" /> All challenges
    </button>

    <div v-if="!route.query.code" class="game-challenge-actions">
      <UModal v-model:open="showSearch" title="Search challenge" description="Enter a challenge code to find a challenge.">
        <button type="button" class="game-challenge-search">
          <UIcon name="i-lucide-search" /> Search Challenge
        </button>
        <template #body>
          <form class="game-code-form" @submit.prevent="openCode">
            <label for="challenge-code">Challenge code</label>
            <div>
              <input id="challenge-code" v-model="codeInput" maxlength="8" autocomplete="off" placeholder="8-character code" required>
              <button type="submit" class="game-challenge-primary">Open</button>
            </div>
          </form>
        </template>
      </UModal>
      <UModal v-model:open="showCreate" title="Create challenge" description="Choose a name, seed and game mode for your challenge." :dismissible="!creatingChallenge">
        <button type="button" class="game-challenge-create-button" aria-label="Create challenge">
          <UIcon name="i-lucide-plus" />
        </button>
        <template #body>
          <form class="game-challenge-create-form" @submit.prevent="createSeedChallenge">
            <label for="new-challenge-name">Challenge name</label>
            <input id="new-challenge-name" v-model.trim="newChallengeName" maxlength="60" placeholder="Name your challenge" required :disabled="creatingChallenge || !!createdSeedChallenge">
            <label for="new-challenge-seed">Seed</label>
            <textarea id="new-challenge-seed" v-model="newChallengeSeed" rows="2" placeholder="Enter any text" required :disabled="creatingChallenge || !!createdSeedChallenge" />
            <small>The same seed and game mode produce the same starting game. Seeds are case-sensitive.</small>
            <span>Game mode</span>
            <MenuGameModes v-model="newChallengeConfig" :configs="activeConfigs" :disabled="creatingChallenge || !!createdSeedChallenge" />
            <p v-if="loading && !activeConfigs.length">Loading game modes...</p>
            <p v-else-if="!activeConfigs.length" class="game-challenge-error">No active game modes are available.</p>
            <label for="new-challenge-attempts">Attempts per player: {{ newChallengeAttempts === 0 ? 'Unlimited' : newChallengeAttempts }}</label>
            <input id="new-challenge-attempts" v-model.number="newChallengeAttempts" type="range" min="0" max="5" step="1" :aria-valuetext="newChallengeAttempts === 0 ? 'Unlimited' : `${newChallengeAttempts} attempts`" :disabled="creatingChallenge || !!createdSeedChallenge">
            <p v-if="createError" class="game-challenge-error" role="alert">{{ createError }}</p>
            <button type="submit" class="game-challenge-primary" :disabled="creatingChallenge || (!createdSeedChallenge && (!newChallengeConfig || loading))">
              {{ createdSeedChallenge ? 'Open challenge' : creatingChallenge ? 'Creating...' : 'Create Challenge' }}
            </button>
          </form>
        </template>
      </UModal>
    </div>

    <p v-if="error" class="game-challenge-error" role="alert">{{ error }}</p>
    <MenuLoading v-if="loading" text="Loading challenges..." :size="8" />
    <template v-else-if="detail">
      <div class="game-challenge-title">
        <span class="game-challenge-eyebrow"><UIcon name="i-lucide-swords" /> Challenge</span>
        <div class="game-challenge-title-row">
          <h2 id="challenges-title">{{ detail.challenge.name }}</h2>
          <button type="button" class="game-challenge-icon-button" :aria-label="showShare ? 'Hide sharing' : 'Share challenge'" :aria-expanded="showShare" aria-controls="challenge-share" @click="showShare = !showShare">
            <UIcon name="i-lucide-share-2" />
          </button>
        </div>
      </div>
      <div v-if="showShare" id="challenge-share" class="game-challenge-share">
        <p>Game code: <strong>{{ detail.challenge.code }}</strong></p>
        <label for="challenge-link">Challenge link</label>
        <input id="challenge-link" :value="challengeLink" readonly @focus="($event.target as HTMLInputElement).select()">
        <button type="button" @click="copyChallengeLink">Copy link</button>
        <p v-if="shareMessage" role="status">{{ shareMessage }}</p>
      </div>
      <div class="game-challenge-status">
        <template v-if="detail.challenge.closed">
          <div class="game-challenge-status-heading"><UIcon name="i-lucide-trophy" /> Challenge complete</div>
          <p v-if="winner">Winner: <strong>{{ winner.username }}</strong> · {{ winner.highScore }} points</p>
          <p v-else>{{ scoredParticipants.length ? 'Final results are unavailable.' : 'No completed attempts.' }}</p>
        </template>
        <template v-else-if="attemptsUsed">
          <div class="game-challenge-status-heading"><UIcon name="i-lucide-flag" /> No attempts left</div>
          <p>An unfinished attempt can still be resumed from the main menu.</p>
        </template>
        <template v-else>
          <div class="game-challenge-attempts">
            <div>
              <span class="game-challenge-status-heading"><UIcon name="i-lucide-zap" /> {{ attemptsLeft === null ? 'Unlimited attempts' : `${attemptsLeft} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left` }}</span>
              <p>Ready for another adventure?</p>
            </div>
            <button type="button" class="game-challenge-primary" :disabled="starting || closing || checkingClose" @click="startChallenge">
              <UIcon name="i-lucide-play" /> {{ starting ? 'Starting...' : 'Try Challenge' }}
            </button>
          </div>
          <p class="game-challenge-note">Starting a challenge replaces any other unfinished game. An existing attempt can be resumed from the menu.</p>
        </template>
      </div>
      <template v-if="detail.challenge.ownerId === playerId && !detail.challenge.closed">
        <button v-if="!confirmClose" type="button" :disabled="starting || closing || checkingClose" @click="prepareClose">{{ checkingClose ? 'Checking games...' : 'Close challenge' }}</button>
        <div v-else class="game-challenge-share">
          <p>Close permanently? {{ detail.runningCount }} {{ detail.runningCount === 1 ? 'game is' : 'games are' }} currently running. Scores from unfinished attempts will not count.</p>
          <button type="button" :disabled="closing" @click="confirmClose = false">Cancel</button>
          <button type="button" :disabled="closing" @click="closeChallenge">{{ closing ? 'Closing...' : 'Confirm close' }}</button>
        </div>
      </template>
      <div class="game-challenge-leaderboard">
        <div class="game-challenge-leaderboard-title">
          <h3><UIcon name="i-lucide-trophy" /> Leaderboard</h3>
          <button type="button" class="game-challenge-icon-button" aria-label="Refresh leaderboard" :disabled="checkingClose || closing" @click="refresh">
            <UIcon name="i-lucide-refresh-cw" />
          </button>
        </div>
        <p>Refresh to see the latest scores. Running scores count only if the game is finished before the challenge closes.</p>
      </div>
      <p v-if="!scoredParticipants.length" class="game-challenge-empty">No scores yet. Be the first to play!</p>
      <ol class="game-challenge-list">
        <li v-for="(player, index) in scoredParticipants" :key="player.id" class="game-challenge-card" :class="{ 'game-challenge-card-running': player.isRunning }">
          <div class="game-challenge-rank">
            <strong>#{{ index + 1 }}<span v-if="player.id === playerId"> · You</span></strong>
            <span class="game-challenge-attempt-count">
              Attempts {{ player.attempts }} (Best: #{{ player.bestAttempt ?? '-' }})
            </span>
            <span class="game-challenge-score-status" :class="{ 'game-challenge-score-running': player.isRunning }">
              <UIcon :name="player.isRunning ? 'i-lucide-circle-play' : 'i-lucide-circle-check'" />
              {{ player.isRunning ? 'Currently running' : 'Finished' }}
            </span>
          </div>
          <MenuScoreResult :username="player.username" :high-score="player.highScore!" :turn="player.turn ?? 0" :date="player.bestAt" />
        </li>
      </ol>
    </template>
    <template v-else-if="!route.query.code">
      <label class="game-challenge-filter">
        <input v-model="showClosed" type="checkbox" role="switch">
        Show closed challenges
      </label>
      <div class="game-challenge-switcher" role="group" aria-label="Challenge selection">
        <button type="button" :aria-pressed="view === 'own'" :class="{ selected: view === 'own' }" @click="view = 'own'">Own</button>
        <button type="button" :aria-pressed="view === 'participated'" :class="{ selected: view === 'participated' }" @click="view = 'participated'">Participated</button>
      </div>
      <p v-if="!visibleChallenges.length">
        {{ !showClosed && selectedChallenges.length ? 'No open challenges in this selection. Turn on closed challenges to see the rest.' : 'No challenges in this selection yet.' }}
      </p>
      <ul v-else class="game-challenge-list">
        <li v-for="item in visibleChallenges" :key="item.challenge.code">
          <button type="button" class="game-challenge-card game-challenge-link" @click="showChallenge(item.challenge.code)">
            <template v-if="!item.challenge.closed">
              <img v-if="!failedSprites.has(item.challenge.configId)" :src="spriteUrl(gameModeSpritePath(item.challenge.configId))" alt="" @error="failedSprites.add(item.challenge.configId)">
              <UIcon v-else name="i-lucide-cog" class="game-mode-fallback" />
              <span class="game-challenge-summary">
                <strong>{{ item.challenge.name }}</strong>
                <small>Game mode: {{ modeNames.get(item.challenge.configId) ?? item.challenge.configId }}</small>
                <small>Placement: {{ placement(item.participants) }} / {{ item.participants.length }}</small>
              </span>
            </template>
            <span v-else class="game-challenge-closed-overlay">
              <span class="game-challenge-closed-heading">
                <span class="game-challenge-closed-art" role="img" aria-label="Closed challenge">
                  <img v-if="!failedSprites.has(item.challenge.configId)" :src="spriteUrl(gameModeSpritePath(item.challenge.configId))" alt="" @error="failedSprites.add(item.challenge.configId)">
                  <UIcon v-else name="i-lucide-cog" class="game-mode-fallback" />
                  <UIcon name="i-lucide-lock-keyhole" class="game-challenge-lock" />
                </span>
                <span class="game-challenge-closed-title">
                  <strong>{{ item.challenge.name }}</strong>
                  <small>{{ item.participants.length }} {{ item.participants.length === 1 ? 'participant' : 'participants' }}</small>
                </span>
              </span>
              <span class="game-challenge-podium">
                <span><small>Winner</small><strong>{{ item.topPlayers[0]?.username ?? '—' }}<template v-if="item.topPlayers[0]?.id === playerId"> · You</template></strong></span>
                <span><small>2nd place</small><strong>{{ item.topPlayers[1]?.username ?? '—' }}<template v-if="item.topPlayers[1]?.id === playerId"> · You</template></strong></span>
                <span v-if="item.myPlace === 0 || item.myPlace > 2"><small>Your place</small><strong>{{ item.myPlace ? `#${item.myPlace}` : 'Not ranked' }}</strong></span>
              </span>
            </span>
          </button>
        </li>
      </ul>
    </template>
  </section>
</template>

<script setup lang="ts">
import type { AvailableConfig } from '~~/game/configValidation'
import type { ChallengeParticipant } from '~/composables/useChallenges'
import { gameModeSpritePath, selectGameMode } from '~/utils/gameModes'

const router = useRouter()
const route = useRoute()
const spriteUrl = useSpriteUrl()
const tracking = useGameTracking()
const challenges = useChallenges()
type ChallengeDetail = Awaited<ReturnType<typeof challenges.load>>
const configs = ref<AvailableConfig[]>([])
const items = ref<ChallengeDetail[]>([])
const detail = ref<ChallengeDetail | null>(null)
const playerId = ref('')
const codeInput = ref('')
const showSearch = ref(false)
const showCreate = ref(false)
const creatingChallenge = ref(false)
const createdSeedChallenge = ref('')
const createError = ref('')
const newChallengeName = ref('')
const newChallengeSeed = ref('')
const newChallengeConfig = ref('')
const newChallengeAttempts = ref(0)
const view = ref<'own' | 'participated'>('own')
const showClosed = ref(true)
const loading = ref(true)
const starting = ref(false)
const closing = ref(false)
const checkingClose = ref(false)
const confirmClose = ref(false)
const error = ref('')
const showShare = ref(false)
const shareMessage = ref('')
const failedSprites = ref(new Set<string>())
let refreshId = 0
const myEntry = computed(() => detail.value?.participants.find(player => player.id === playerId.value))
const attemptsLeft = computed(() => detail.value?.challenge.maxAttempts == null
  ? null
  : Math.max(0, detail.value.challenge.maxAttempts - (myEntry.value?.attempts ?? 0)))
const attemptsUsed = computed(() => attemptsLeft.value === 0)
const winner = computed(() => detail.value?.participants.find(player => player.id === detail.value?.challenge.winnerId))
const challengeLink = computed(() => {
  if (!detail.value || !import.meta.client) return ''
  return new URL(router.resolve({ path: '/challenges', query: { code: detail.value.challenge.code } }).href, window.location.origin).href
})
const scoredParticipants = computed(() => detail.value?.participants.filter(player => player.highScore !== null) ?? [])
const modeNames = computed(() => new Map(configs.value.map(config => [config.id, config.name])))
const activeConfigs = computed(() => configs.value.filter(config => !config.archived))
const selectedChallenges = computed(() => items.value.filter(item =>
  view.value === 'own' ? item.challenge.ownerId === playerId.value : item.challenge.ownerId !== playerId.value))
const visibleChallenges = computed(() => selectedChallenges.value
  .filter(item => showClosed.value || !item.challenge.closed)
  .map((item) => {
    const scored = item.participants.filter(player => player.highScore !== null)
    return {
      ...item,
      topPlayers: scored.slice(0, 2),
      myPlace: scored.findIndex(player => player.id === playerId.value) + 1
    }
  }))

function placement(participants: ChallengeParticipant[]): string {
  const index = participants.findIndex(player => player.id === playerId.value && player.highScore !== null)
  return index < 0 ? '–' : String(index + 1)
}

async function showChallenge(code: string) {
  await router.push({ path: '/challenges', query: { code } })
}

function openCode() {
  showSearch.value = false
  void showChallenge(codeInput.value.trim().toUpperCase())
}

async function createSeedChallenge() {
  if (creatingChallenge.value) return
  creatingChallenge.value = true
  createError.value = ''
  try {
    if (!createdSeedChallenge.value) {
      createdSeedChallenge.value = await challenges.createFromSeed(
        newChallengeConfig.value, newChallengeSeed.value, newChallengeName.value,
        newChallengeAttempts.value === 0 ? null : newChallengeAttempts.value,
      )
    }
    const navigationFailure = await router.push({ path: '/challenges', query: { code: createdSeedChallenge.value } })
    if (navigationFailure) throw navigationFailure
  } catch (cause) {
    console.error('Could not create challenge.', cause)
    createError.value = createdSeedChallenge.value
      ? 'Challenge created, but could not be opened. Please try again.'
      : cause instanceof Error ? cause.message : 'Could not create challenge. Please try again.'
  } finally {
    creatingChallenge.value = false
  }
}

async function closeDetail() {
  await router.push('/challenges')
}

async function copyChallengeLink() {
  try {
    await navigator.clipboard.writeText(challengeLink.value)
    shareMessage.value = 'Link copied.'
  } catch (cause) {
    console.error('Could not copy challenge link.', cause)
    shareMessage.value = 'Could not copy the link. Select it above to copy it.'
  }
}

async function refresh() {
  const requestId = ++refreshId
  loading.value = true
  error.value = ''
  try {
    const code = typeof route.query.code === 'string' ? route.query.code.trim().toUpperCase() : ''
    codeInput.value = code
    if (code) {
      const loaded = await challenges.load(code)
      if (requestId === refreshId) detail.value = loaded
    } else {
      const loaded = await challenges.list()
      if (requestId === refreshId) {
        detail.value = null
        items.value = loaded
      }
    }
  } catch (cause) {
    console.error('Could not load challenges.', cause)
    if (requestId === refreshId) {
      detail.value = null
      error.value = cause instanceof Error ? cause.message : 'Could not load challenges. Please try again.'
    }
  } finally {
    if (requestId === refreshId) loading.value = false
  }
}

async function startChallenge() {
  if (!detail.value) return
  starting.value = true
  error.value = ''
  try {
    await challenges.start(detail.value.challenge.code)
    await router.push({ path: '/game', query: { resume: '1' } })
  } catch (cause) {
    console.error('Could not start challenge.', cause)
    error.value = cause instanceof Error ? cause.message : 'Could not start challenge. Please try again.'
  } finally {
    starting.value = false
  }
}

async function prepareClose() {
  if (!detail.value || checkingClose.value) return
  const code = detail.value.challenge.code
  checkingClose.value = true
  error.value = ''
  try {
    const updated = await challenges.load(code)
    if (typeof route.query.code !== 'string' || route.query.code.trim().toUpperCase() !== code) return
    detail.value = updated
    confirmClose.value = !updated.challenge.closed
  } catch (cause) {
    console.error('Could not check running challenge games.', cause)
    error.value = 'Could not check running games. Please try again before closing.'
  } finally {
    checkingClose.value = false
  }
}

async function closeChallenge() {
  if (!detail.value || closing.value) return
  const code = detail.value.challenge.code
  const previousCount = detail.value.runningCount
  closing.value = true
  error.value = ''
  try {
    const updated = await challenges.load(code)
    if (typeof route.query.code !== 'string' || route.query.code.trim().toUpperCase() !== code) return
    if (updated.challenge.closed) {
      detail.value = updated
      confirmClose.value = false
      return
    }
    if (updated.runningCount !== previousCount) {
      detail.value = updated
      error.value = 'The number of running games changed. Please review the updated count before closing.'
      return
    }
    await challenges.close(code)
    confirmClose.value = false
    await refresh()
  } catch (cause) {
    console.error('Could not close challenge.', cause)
    error.value = cause instanceof Error ? cause.message : 'Could not close challenge. Please try again.'
  } finally {
    closing.value = false
  }
}

watch(() => route.query.code, () => {
  showSearch.value = false
  showCreate.value = false
  if (createdSeedChallenge.value) {
    newChallengeName.value = ''
    newChallengeSeed.value = ''
    newChallengeAttempts.value = 0
  }
  createdSeedChallenge.value = ''
  createError.value = ''
  confirmClose.value = false
  showShare.value = false
  shareMessage.value = ''
  if (tracking.ready.value) void refresh()
})
onMounted(async () => {
  await tracking.connect()
  if (!tracking.ready.value) {
    error.value = tracking.error.value
    loading.value = false
    return
  }
  try {
    playerId.value = challenges.playerId()
    configs.value = await tracking.loadConfigs(true)
    newChallengeConfig.value = selectGameMode(activeConfigs.value, '')
    await refresh()
  } catch (cause) {
    console.error('Could not load challenge game modes.', cause)
    error.value = 'Could not load challenge game modes. Please reload the page.'
    loading.value = false
  }
})
</script>

<style scoped>
.game-challenges { display: grid; width: min(100%, 34rem); align-self: start; gap: 1rem; }
.game-challenge-header { display: grid; grid-template-columns: 2.5rem 4rem 1fr; align-items: center; gap: 0.75rem; }
.game-challenge-header :deep(.game-logo) { width: 4rem; height: 4rem; }
h1 { font-size: clamp(1.5rem, 6vw, 2rem); font-weight: 850; }
h2, h3, p { margin: 0; }
button, input { padding: 0.65rem; border: 1px solid var(--ui-border); border-radius: 0.7rem; }
button { cursor: pointer; }
button:disabled { cursor: wait; opacity: 0.6; }
.game-challenge-primary { display: inline-flex; align-items: center; justify-content: center; gap: 0.4rem; border-color: transparent; background: var(--game-accent-strong); color: var(--ui-text-inverted); font-weight: 750; }
.game-challenge-back { display: inline-flex; width: fit-content; align-items: center; gap: 0.4rem; border: 0; background: transparent; color: var(--ui-text-muted); font-weight: 700; }
.game-challenge-actions { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.5rem; }
.game-challenge-search { display: flex; align-items: center; justify-content: center; gap: 0.5rem; background: var(--ui-bg-elevated); font-weight: 750; }
.game-challenge-create-button { display: grid; width: 3rem; place-items: center; background: var(--ui-bg-elevated); color: var(--game-gold-text); font-size: 1.5rem; }
.game-challenge-create-form { display: grid; gap: 0.6rem; }
.game-challenge-create-form label, .game-challenge-create-form > span { font-weight: 700; }
.game-challenge-create-form textarea { width: 100%; padding: 0.65rem; border: 1px solid var(--ui-border); border-radius: 0.7rem; resize: vertical; }
.game-challenge-create-form small { color: var(--ui-text-muted); }
.game-challenge-create-form input[type="range"] { width: 100%; padding: 0; accent-color: var(--game-accent-strong); }
.game-code-form { display: grid; gap: 0.4rem; font-weight: 700; }
.game-code-form div { display: flex; gap: 0.5rem; }
.game-code-form input { flex: 1; min-width: 0; text-transform: uppercase; }
.game-challenge-title { display: grid; gap: 0.4rem; padding: 1.4rem; border: 1px solid color-mix(in srgb, var(--game-accent-strong) 35%, var(--ui-border)); border-radius: 1.1rem; background: linear-gradient(135deg, color-mix(in srgb, var(--game-accent-strong) 18%, var(--ui-bg-elevated)), var(--ui-bg-elevated)); }
.game-challenge-eyebrow { display: flex; align-items: center; gap: 0.35rem; color: var(--game-accent-strong); font-size: 0.75rem; font-weight: 850; letter-spacing: 0.1em; text-transform: uppercase; }
.game-challenge-title-row { display: flex; align-items: center; gap: 0.75rem; }
.game-challenge-title h2 { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: clamp(1.75rem, 7vw, 2.5rem); font-weight: 900; line-height: 1.1; }
.game-challenge-icon-button { display: inline-grid; flex: 0 0 auto; width: 2.25rem; height: 2.25rem; padding: 0; place-items: center; background: var(--ui-bg-elevated); color: var(--ui-text-muted); font-size: 1.1rem; }
.game-challenge-status { display: grid; gap: 0.75rem; padding: 1.1rem; border: 1px solid var(--ui-border); border-radius: 1rem; background: var(--ui-bg-elevated); }
.game-challenge-status-heading { display: flex; align-items: center; gap: 0.4rem; font-size: 1.05rem; font-weight: 850; }
.game-challenge-status-heading > :first-child { color: var(--game-accent-strong); }
.game-challenge-status p { color: var(--ui-text-muted); font-size: 0.875rem; }
.game-challenge-attempts { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; }
.game-challenge-attempts > div { display: grid; gap: 0.25rem; }
.game-challenge-note { padding-top: 0.75rem; border-top: 1px solid var(--ui-border); }
.game-challenge-leaderboard { display: grid; justify-items: center; gap: 0.4rem; padding-top: 0.75rem; text-align: center; }
.game-challenge-leaderboard-title { display: grid; width: 100%; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 0.65rem; }
.game-challenge-leaderboard-title h3 { grid-column: 2; }
.game-challenge-leaderboard-title button { justify-self: start; }
.game-challenge-leaderboard h3 { display: flex; align-items: center; gap: 0.45rem; font-size: clamp(1.4rem, 5vw, 1.8rem); font-weight: 900; }
.game-challenge-leaderboard h3 > :first-child { color: var(--game-accent-strong); }
.game-challenge-leaderboard p, .game-challenge-empty { color: var(--ui-text-muted); font-size: 0.85rem; text-align: center; }
.game-challenge-share { display: grid; gap: 0.5rem; padding: 1rem; border: 1px solid var(--ui-border); border-radius: 0.8rem; background: var(--ui-bg-elevated); }
.game-challenge-share input { width: 100%; }
.game-challenge-filter { display: inline-flex; align-items: center; justify-self: end; gap: 0.55rem; color: var(--ui-text-muted); font-size: 0.875rem; font-weight: 700; cursor: pointer; }
.game-challenge-filter input { position: relative; width: 2.4rem; height: 1.35rem; padding: 0; border: 0; border-radius: 1rem; appearance: none; background: var(--ui-border); cursor: pointer; }
.game-challenge-filter input::before { position: absolute; top: 0.2rem; left: 0.2rem; width: 0.95rem; height: 0.95rem; border-radius: 50%; background: white; content: ''; transition: transform 0.15s ease; }
.game-challenge-filter input:checked { background: var(--game-accent-strong); }
.game-challenge-filter input:checked::before { transform: translateX(1.05rem); }
.game-challenge-filter input:focus-visible { outline: 2px solid var(--game-accent-strong); outline-offset: 3px; }
.game-challenge-switcher { display: grid; grid-template-columns: 1fr 1fr; gap: 0.25rem; padding: 0.25rem; background: var(--ui-bg-muted); border-radius: 0.8rem; }
.game-challenge-switcher button { border: 0; background: transparent; }
.game-challenge-switcher .selected { background: var(--ui-bg-elevated); font-weight: 750; }
.game-challenge-list { display: grid; gap: 0.75rem; margin: 0; padding: 0; list-style: none; }
.game-challenge-card { display: grid; gap: 0.75rem; padding: 1rem; border: 1px solid var(--ui-border); border-radius: 1rem; background: var(--ui-bg-elevated); }
.game-challenge-card-running { border-color: var(--game-accent-strong); }
.game-challenge-rank { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; }
.game-challenge-attempt-count { color: var(--ui-text-muted); font-size: 0.8rem; font-variant-numeric: tabular-nums; font-weight: 700; white-space: nowrap; }
.game-challenge-score-status { display: inline-flex; align-items: center; gap: 0.3rem; margin-left: auto; color: var(--ui-text-muted); font-size: 0.8rem; font-weight: 700; }
.game-challenge-score-running { color: var(--game-accent-text); }
.game-challenge-link { width: 100%; grid-template-columns: 3.5rem minmax(0, 1fr); align-items: center; text-align: left; }
.game-challenge-link img, .game-mode-fallback { width: 3.5rem; height: 3.5rem; border-radius: 0.5rem; object-fit: cover; }
.game-challenge-summary { display: grid; gap: 0.3rem; }
.game-challenge-link small { color: var(--ui-text-muted); }
.game-challenge-closed-overlay { display: grid; grid-column: 1 / -1; gap: 0.8rem; min-width: 0; padding: 0.25rem; }
.game-challenge-closed-heading { display: flex; align-items: center; gap: 0.65rem; }
.game-challenge-closed-art { display: grid; flex: 0 0 auto; place-items: center; overflow: hidden; border-radius: 0.5rem; background: #101827; }
.game-challenge-closed-art > * { grid-area: 1 / 1; }
.game-challenge-closed-art > img, .game-challenge-closed-art > .game-mode-fallback { opacity: 0.5; }
.game-challenge-lock { color: white; font-size: 1.5rem; filter: drop-shadow(0 1px 3px #000); }
.game-challenge-closed-title { display: grid; min-width: 0; gap: 0.15rem; }
.game-challenge-closed-heading strong, .game-challenge-podium strong { overflow-wrap: anywhere; }
.game-challenge-podium { display: flex; flex-wrap: wrap; gap: 0.6rem 1.25rem; padding-top: 0.65rem; border-top: 1px solid var(--ui-border); }
.game-challenge-podium > span { display: grid; flex: 1 1 6rem; min-width: 0; gap: 0.15rem; }
.game-challenge-podium strong { font-size: 0.9rem; }
.game-challenge-error { color: var(--game-damage-text); }
</style>
