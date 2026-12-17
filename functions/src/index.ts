import { initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { DocumentReference } from 'firebase-admin/firestore'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import { onDocumentUpdated } from 'firebase-functions/v2/firestore'
import type { CallableRequest } from 'firebase-functions/v2/https'
import { createHash, randomInt } from 'node:crypto'
import { parseAvailableConfig } from '../../game/configValidation.ts'
import { createInitialState, createSpawnHistory } from '../../game/initialState.ts'
import { persistedGameStateSchema } from '../../game/stateValidation.ts'
import { challengeCompletionTime, rankChallengeScores } from '../../game/challengeRanking.ts'

initializeApp()

function requireAdmin(request: CallableRequest) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in as an administrator.')
  if (request.auth.token.admin !== true || request.auth.token.firebase.sign_in_provider !== 'google.com') {
    throw new HttpsError('permission-denied', 'A Google administrator account is required.')
  }
}

function isConfigId(id: unknown): id is string {
  return typeof id === 'string' && id.length <= 1500
    && /^[a-zA-Z0-9_-]+$/.test(id) && !/^__.*__$/.test(id)
}

export const publishConfig = onCall({ region: 'europe-west1' }, async (request) => {
  requireAdmin(request)
  const data: unknown = request.data
  if (!data || typeof data !== 'object' || !('id' in data) || !isConfigId(data.id)) {
    throw new HttpsError('invalid-argument', 'Use a new config ID containing only letters, numbers, underscores, or hyphens.')
  }
  if (!('name' in data) || !('rules' in data)) {
    throw new HttpsError('invalid-argument', 'A name and complete rules are required.')
  }

  let config
  try {
    config = parseAvailableConfig(data.id, { name: data.name, rules: data.rules })
  } catch (error) {
    throw new HttpsError('invalid-argument', error instanceof Error ? error.message : 'Invalid configuration.')
  }

  try {
    await getFirestore().collection('configs').doc(config.id).create({
      name: config.name,
      rules: config.rules
    })
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 6) {
      throw new HttpsError('already-exists', 'That config ID already exists. Publish with a new ID.')
    }
    console.error('Could not publish configuration.', error)
    throw new HttpsError('internal', 'Could not publish the configuration. Check the function logs.')
  }

  return { id: config.id }
})

export const setConfigArchived = onCall({ region: 'europe-west1' }, async (request) => {
  requireAdmin(request)
  const data: unknown = request.data
  if (!data || typeof data !== 'object' || !('id' in data) || !isConfigId(data.id)
    || !('archived' in data) || typeof data.archived !== 'boolean') {
    throw new HttpsError('invalid-argument', 'A valid config ID and archive status are required.')
  }

  const id = data.id
  const archived = data.archived
  try {
    const firestore = getFirestore()
    const reference = firestore.collection('configs').doc(id)
    await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference)
      if (!snapshot.exists) throw new HttpsError('not-found', 'That configuration no longer exists.')
      const previous = snapshot.data()!
      const epoch = typeof previous.challengeEpoch === 'number' ? previous.challengeEpoch : 0
      transaction.update(reference, {
        archived,
        ...((previous.archived === true) !== archived ? { challengeEpoch: epoch + 1 } : {})
      })
    })
  } catch (error) {
    if (error instanceof HttpsError) throw error
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 5) {
      throw new HttpsError('not-found', 'That configuration no longer exists.')
    }
    console.error('Could not update configuration archive status.', error)
    throw new HttpsError('internal', 'Could not update the configuration. Check the function logs.')
  }
  return { id, archived }
})

function requirePlayer(request: CallableRequest): string {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to use challenges.')
  return request.auth.uid
}

function challengeCode(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z0-9]{8}$/.test(value)) {
    throw new HttpsError('invalid-argument', 'Enter an eight-character challenge code.')
  }
  return value
}

export const createChallenge = onCall({ region: 'europe-west1' }, async (request) => {
  const uid = requirePlayer(request)
  const data: unknown = request.data
  if (!data || typeof data !== 'object' || !('name' in data) || typeof data.name !== 'string'
    || !data.name.trim() || data.name.trim().length > 60 || !('maxAttempts' in data)
    || !(data.maxAttempts === null || (Number.isInteger(data.maxAttempts)
      && typeof data.maxAttempts === 'number' && data.maxAttempts >= 1 && data.maxAttempts <= 5))) {
    throw new HttpsError('invalid-argument', 'Provide a name and a limit of 1–5 attempts or unlimited.')
  }
  let source: { type: 'game', gameId: string } | { type: 'seed', configId: string, initialSeed: number }
  if ('gameId' in data && isConfigId(data.gameId) && !('seed' in data) && !('configId' in data)) {
    source = { type: 'game', gameId: data.gameId }
  } else if (!('gameId' in data) && 'configId' in data && isConfigId(data.configId)
    && 'seed' in data && typeof data.seed === 'string' && data.seed.length > 0) {
    source = { type: 'seed', configId: data.configId, initialSeed: createHash('sha256').update(data.seed, 'utf8').digest().readUInt32BE(0) }
  } else {
    throw new HttpsError('invalid-argument', 'Provide a completed game or a game mode and seed.')
  }
  const firestore = getFirestore()
  const playerRef = firestore.collection('players').doc(uid)
  const sourceRef = source.type === 'game' ? playerRef.collection('games').doc(source.gameId) : playerRef
  const name = data.name.trim()
  const maxAttempts = data.maxAttempts
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('')
    const challenge = firestore.collection('challenges').doc(code)
    try {
      await firestore.runTransaction(async (transaction) => {
        const [sourceSnapshot, existing] = await Promise.all([transaction.get(sourceRef), transaction.get(challenge)])
        if (existing.exists) throw new HttpsError('already-exists', 'Challenge code collision.')
        const saved = sourceSnapshot.data()
        let configId: string
        let initialSeed: number
        if (source.type === 'game') {
          if (!saved || saved.status !== 'game-over' || !isConfigId(saved.configId)
            || !Number.isInteger(saved.initialSeed) || saved.initialSeed < 0 || saved.initialSeed > 0xffffffff
            || typeof saved.highScore !== 'number' || !Number.isFinite(saved.highScore)
            || typeof saved.turn !== 'number' || typeof saved.username !== 'string') {
            throw new HttpsError('failed-precondition', 'A completed saved game is required.')
          }
          configId = saved.configId
          initialSeed = saved.initialSeed
        } else {
          if (!saved || typeof saved.username !== 'string' || !saved.username.trim()) {
            throw new HttpsError('failed-precondition', 'A player profile is required.')
          }
          configId = source.configId
          initialSeed = source.initialSeed
        }
        const configRef = firestore.collection('configs').doc(configId)
        const config = await transaction.get(configRef)
        if (!config.exists || config.data()?.archived === true) {
          throw new HttpsError('failed-precondition', 'This game mode is no longer available.')
        }
        if (source.type === 'seed') parseAvailableConfig(configId, config.data())
        transaction.create(challenge, {
          name, ownerId: uid, configId, initialSeed,
          maxAttempts, createdAt: Date.now(), closed: false,
          challengeEpoch: config.data()?.challengeEpoch ?? 0
        })
        if (source.type === 'game') {
          transaction.create(challenge.collection('participants').doc(uid), {
            username: saved!.username, attempts: 1, highScore: saved!.highScore, turn: saved!.turn,
            bestAt: sourceSnapshot.updateTime ?? null, bestAttempt: 1, lastGameId: source.gameId,
          })
        }
        transaction.create(playerRef.collection('challenges').doc(code), { owner: true })
      })
      return { code }
    } catch (error) {
      if (error instanceof HttpsError && error.code === 'already-exists') continue
      throw error
    }
  }
  throw new HttpsError('resource-exhausted', 'Could not generate a challenge code. Please try again.')
})

export const startChallenge = onCall({ region: 'europe-west1' }, async (request) => {
  const uid = requirePlayer(request)
  const code = challengeCode(request.data?.code)
  const firestore = getFirestore()
  const player = firestore.collection('players').doc(uid)
  const challenge = firestore.collection('challenges').doc(code)
  const participant = challenge.collection('participants').doc(uid)
  const game = player.collection('games').doc()
  return firestore.runTransaction(async (transaction) => {
    const [profile, challengeSnapshot, entry] = await Promise.all([
      transaction.get(player), transaction.get(challenge), transaction.get(participant)
    ])
    if (!profile.exists || typeof profile.data()?.username !== 'string') {
      throw new HttpsError('failed-precondition', 'A player profile is required.')
    }
    const data = challengeSnapshot.data()
    if (!data) throw new HttpsError('not-found', 'Challenge not found.')
    const configSnapshot = await transaction.get(firestore.collection('configs').doc(data.configId))
    if (!configSnapshot.exists || configSnapshot.data()?.archived === true || data.closed === true
      || (data.challengeEpoch ?? 0) !== (configSnapshot.data()?.challengeEpoch ?? 0)) {
      throw new HttpsError('failed-precondition', 'This challenge is closed.')
    }
    const config = parseAvailableConfig(data.configId, configSnapshot.data())
    const activeId: unknown = profile.data()?.activeGameId
    if (activeId != null && !isConfigId(activeId)) {
      throw new HttpsError('failed-precondition', 'Invalid active game reference.')
    }
    const active = typeof activeId === 'string'
      ? await transaction.get(player.collection('games').doc(activeId)) : undefined
    if (active?.exists && active.data()?.status === 'active' && active.data()?.challengeId === code) {
      return { gameId: active.id }
    }
    const attempts = entry.data()?.attempts ?? 0
    if (data.maxAttempts !== null && attempts >= data.maxAttempts) {
      throw new HttpsError('resource-exhausted', 'You have used all attempts for this challenge.')
    }
    const state = createInitialState(data.initialSeed, config.rules)
    const savedState = persistedGameStateSchema.parse(state)
    if (active?.exists && active.data()?.status === 'active') {
      transaction.update(active.ref, { status: 'aborted', endTime: Date.now() })
    }
    transaction.create(game, {
      username: profile.data()!.username, startTime: Date.now(), endTime: null,
      turn: savedState.turn, score: 0, highScore: 0, status: 'active',
      initialSeed: data.initialSeed, configId: data.configId, challengeId: code,
      challengeAttempt: attempts + 1,
      state: savedState, spawnHistory: createSpawnHistory(state).slice(-7), step: 0
    })
    transaction.set(participant, entry.exists
      ? { attempts: attempts + 1 }
      : { username: profile.data()!.username, attempts: 1, highScore: null, turn: null },
    { merge: true })
    transaction.set(player.collection('challenges').doc(code), { owner: data.ownerId === uid })
    transaction.update(player, { activeGameId: game.id })
    return { gameId: game.id }
  })
})

export const updateChallengeScore = onDocumentUpdated({
  document: 'players/{playerId}/games/{gameId}', region: 'europe-west1', retry: true
}, async (event) => {
  const before = event.data?.before.data()
  const game = event.data?.after.data()
  if (!game || before?.status === 'game-over' || game.status !== 'game-over'
    || game.challengeResultChecked === true
    || typeof game.challengeId !== 'string' || !/^[A-Z0-9]{8}$/.test(game.challengeId)
    || typeof game.highScore !== 'number' || !Number.isFinite(game.highScore)
    || typeof game.turn !== 'number' || typeof game.username !== 'string') return
  const firestore = getFirestore()
  const challenge = firestore.collection('challenges').doc(game.challengeId)
  const participant = challenge.collection('participants').doc(event.params.playerId)
  await firestore.runTransaction(async (transaction) => {
    const [current, challengeSnapshot] = await Promise.all([transaction.get(participant), transaction.get(challenge)])
    if (!current.exists) throw new Error('Challenge participant missing for completed game.')
    const challengeData = challengeSnapshot.data()
    if (!challengeData) throw new Error('Challenge missing for completed game.')
    const config = await transaction.get(firestore.collection('configs').doc(challengeData.configId))
    if (!config.exists || config.data()?.archived === true || challengeData.closed === true
      || (challengeData.challengeEpoch ?? 0) !== (config.data()?.challengeEpoch ?? 0)) return
    const best = current.data()?.highScore
    if (best === null || typeof best !== 'number' || game.highScore > best) {
      const attempts: unknown = current.data()?.attempts
      const bestAttempt = game.challengeAttempt ?? attempts
      if (typeof attempts !== 'number' || !Number.isInteger(attempts)
        || typeof bestAttempt !== 'number' || !Number.isInteger(bestAttempt)
        || bestAttempt < 1 || bestAttempt > attempts) {
        throw new Error('Invalid challenge attempt number.')
      }
      transaction.update(participant, {
        highScore: game.highScore, turn: game.turn, username: game.username,
        bestAt: event.data?.after.updateTime ?? null,
        bestAttempt, lastGameId: event.params.gameId,
      })
    }
  })
})

async function finalizeChallenge(reference: DocumentReference, ownerId?: string, archiveEpoch?: number, requireArchived = false) {
  const firestore = getFirestore()
  await firestore.runTransaction(async (transaction) => {
    const challenge = await transaction.get(reference)
    const data = challenge.data()
    if (!data) throw new HttpsError('not-found', 'Challenge not found.')
    if (ownerId && data.ownerId !== ownerId) throw new HttpsError('permission-denied', 'Only the creator can close this challenge.')
    if (data.closed === true || (archiveEpoch !== undefined && (data.challengeEpoch ?? 0) >= archiveEpoch)) return
    if (requireArchived) {
      const config = await transaction.get(firestore.collection('configs').doc(data.configId))
      if (!config.exists) throw new HttpsError('failed-precondition', 'The challenge game mode could not be found.')
      if (config.data()?.archived !== true && (data.challengeEpoch ?? 0) === (config.data()?.challengeEpoch ?? 0)) {
        throw new HttpsError('failed-precondition', 'This challenge is still open.')
      }
    }
    const participants = await transaction.get(reference.collection('participants'))
    const scores = participants.docs.map((entry) => {
      const player = entry.data()
      const highScore: unknown = player.highScore
      if (!(highScore === null || (typeof highScore === 'number' && Number.isFinite(highScore)))) {
        throw new Error(`Invalid score for challenge participant ${entry.id}.`)
      }
      return {
        id: entry.id,
        highScore,
        bestAt: challengeCompletionTime(player.bestAt),
      }
    })
    const winner = rankChallengeScores(scores).find(player => player.highScore !== null)
    transaction.update(reference, { closed: true, winnerId: winner?.id ?? null })
  })
}

export const closeChallenge = onCall({ region: 'europe-west1' }, async (request) => {
  const uid = requirePlayer(request)
  const code = challengeCode(request.data?.code)
  await finalizeChallenge(getFirestore().collection('challenges').doc(code), uid)
  return { code }
})

export const finalizeArchivedChallenge = onCall({ region: 'europe-west1' }, async (request) => {
  requirePlayer(request)
  const code = challengeCode(request.data?.code)
  await finalizeChallenge(getFirestore().collection('challenges').doc(code), undefined, undefined, true)
  return { code }
})

export const closeArchivedChallenges = onDocumentUpdated({
  document: 'configs/{configId}', region: 'europe-west1', retry: true
}, async (event) => {
  const before = event.data?.before.data()
  const after = event.data?.after.data()
  const previousEpoch = before?.challengeEpoch ?? 0
  const epoch = after?.challengeEpoch ?? 0
  if (typeof epoch !== 'number' || epoch <= previousEpoch) return
  const challenges = await getFirestore().collection('challenges').where('configId', '==', event.params.configId).get()
  for (const challenge of challenges.docs) await finalizeChallenge(challenge.ref, undefined, epoch)
})

export const getChallengeLeaderboard = onCall({ region: 'europe-west1' }, async (request) => {
  requirePlayer(request)
  const code = challengeCode(request.data?.code)
  const firestore = getFirestore()
  const reference = firestore.collection('challenges').doc(code)
  return firestore.runTransaction(async (transaction) => {
    const challenge = await transaction.get(reference)
    if (!challenge.exists) throw new HttpsError('not-found', 'Challenge not found.')
    const data = challenge.data()!
    const config = await transaction.get(firestore.collection('configs').doc(data.configId))
    if (!config.exists) throw new HttpsError('failed-precondition', 'The challenge game mode could not be found.')
    if (data.closed === true || config.data()?.archived === true
      || (data.challengeEpoch ?? 0) !== (config.data()?.challengeEpoch ?? 0)) {
      return { closed: true, participants: [], runningCount: 0 }
    }

    const games = firestore.collectionGroup('games')
      .where('challengeId', '==', code)
      .where('status', '==', 'active')
    const [entries, activeGames] = await Promise.all([
      transaction.get(reference.collection('participants')),
      transaction.get(games),
    ])
    const participants = entries.docs.map((entry) => {
      const participant = entry.data()
      const highScore: unknown = participant.highScore
      const bestAttempt: unknown = participant.bestAttempt
      const lastGameId: unknown = participant.lastGameId
      const turn: unknown = participant.turn
      if (typeof participant.username !== 'string' || !Number.isInteger(participant.attempts)
        || !(highScore === null || (typeof highScore === 'number' && Number.isFinite(highScore)))
        || !(bestAttempt === undefined || bestAttempt === null
          || (typeof bestAttempt === 'number' && Number.isInteger(bestAttempt)
            && bestAttempt >= 1 && bestAttempt <= participant.attempts))
        || !(lastGameId === undefined || lastGameId === null
          || (typeof lastGameId === 'string' && lastGameId.length > 0))
        || !(turn === null || (typeof turn === 'number' && Number.isFinite(turn)))) {
        throw new Error('Invalid challenge participant data.')
      }
      return {
        id: entry.id, username: participant.username, attempts: participant.attempts,
        highScore, turn, bestAttempt: bestAttempt ?? null, lastGameId: lastGameId ?? null,
        bestAt: challengeCompletionTime(participant.bestAt), isRunning: false,
      }
    })
    const byId = new Map(participants.map(participant => [participant.id, participant]))
    let runningCount = 0
    for (const game of activeGames.docs) {
      const parts = game.ref.path.split('/')
      if (parts.length !== 4 || parts[0] !== 'players' || parts[2] !== 'games') continue
      const player = byId.get(parts[1]!)
      if (!player) throw new Error('Challenge participant missing for active game.')
      const active = game.data()
      if (typeof active.highScore !== 'number' || !Number.isFinite(active.highScore)
        || typeof active.turn !== 'number' || !Number.isFinite(active.turn)) {
        throw new Error('Invalid active challenge game data.')
      }
      const activeAttempt: unknown = active.challengeAttempt
      if (!(activeAttempt === undefined || (typeof activeAttempt === 'number'
        && Number.isInteger(activeAttempt) && activeAttempt >= 1 && activeAttempt <= player.attempts))) {
        throw new Error('Invalid active challenge attempt number.')
      }
      runningCount++
      if (player.highScore === null || active.highScore > player.highScore) {
        player.highScore = active.highScore
        player.turn = active.turn
        player.bestAt = null
        player.bestAttempt = activeAttempt ?? player.attempts
        player.lastGameId = game.id
        player.isRunning = true
      }
    }
    return { closed: false, participants: rankChallengeScores(participants), runningCount }
  }, { readOnly: true })
})
