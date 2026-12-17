import { getApps } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { collection, doc, getDocFromServer, getDocsFromServer, getFirestore } from 'firebase/firestore'
import { getFunctions, httpsCallable } from 'firebase/functions'
import { challengeCompletionTime, rankChallengeScores } from '../../game/challengeRanking'

export interface Challenge {
  code: string
  name: string
  ownerId: string
  configId: string
  maxAttempts: number | null
  closed: boolean
  winnerId: string | null
}

export interface ChallengeParticipant {
  id: string
  username: string
  attempts: number
  highScore: number | null
  turn: number | null
  bestAt: number | null
  bestAttempt: number | null
  lastGameId: string | null
  isRunning: boolean
}

interface ChallengeLeaderboard {
  closed: boolean
  participants: ChallengeParticipant[]
  runningCount: number
}

export function useChallenges() {
  function services() {
    const app = getApps()[0]
    if (!app || !getAuth(app).currentUser) throw new Error('Connect before using challenges.')
    return { db: getFirestore(app), functions: getFunctions(app, 'europe-west1'), uid: getAuth(app).currentUser!.uid }
  }

  async function create(gameId: string, name: string, maxAttempts: number | null): Promise<string> {
    const { functions } = services()
    const call = httpsCallable<{ gameId: string, name: string, maxAttempts: number | null }, { code: string }>(functions, 'createChallenge')
    return (await call({ gameId, name, maxAttempts })).data.code
  }

  async function createFromSeed(configId: string, seed: string, name: string, maxAttempts: number | null): Promise<string> {
    const { functions } = services()
    const call = httpsCallable<{ configId: string, seed: string, name: string, maxAttempts: number | null }, { code: string }>(functions, 'createChallenge')
    return (await call({ configId, seed, name, maxAttempts })).data.code
  }

  async function start(code: string) {
    const { functions } = services()
    const call = httpsCallable<{ code: string }, { gameId: string }>(functions, 'startChallenge')
    await call({ code })
  }

  async function close(code: string) {
    const { functions } = services()
    const call = httpsCallable<{ code: string }, { code: string }>(functions, 'closeChallenge')
    await call({ code })
  }

  async function load(code: string, retryOnChange = true): Promise<{ challenge: Challenge, participants: ChallengeParticipant[], runningCount: number }> {
    const { db, functions } = services()
    if (!/^[A-Z0-9]{8}$/.test(code)) throw new Error('Enter an eight-character challenge code.')
    const reference = doc(db, 'challenges', code)
    let snapshot = await getDocFromServer(reference)
    if (!snapshot.exists()) throw new Error('Challenge not found.')
    let data = snapshot.data()
    if (typeof data.name !== 'string' || typeof data.ownerId !== 'string' || typeof data.configId !== 'string'
      || !(data.maxAttempts === null || (Number.isInteger(data.maxAttempts) && data.maxAttempts >= 1 && data.maxAttempts <= 5))
      || !(data.closed === undefined || typeof data.closed === 'boolean')
      || !(data.winnerId === undefined || data.winnerId === null || typeof data.winnerId === 'string')) {
      throw new Error('Invalid challenge data.')
    }
    const config = await getDocFromServer(doc(db, 'configs', data.configId))
    if (!config.exists()) throw new Error('The challenge game mode could not be found.')
    const configData = config.data()
    let closed = data.closed === true || configData.archived === true
      || (data.challengeEpoch ?? 0) !== (configData.challengeEpoch ?? 0)
    if (closed && data.closed !== true) {
      const call = httpsCallable<{ code: string }, { code: string }>(services().functions, 'finalizeArchivedChallenge')
      await call({ code })
      snapshot = await getDocFromServer(reference)
      if (!snapshot.exists()) throw new Error('Challenge no longer exists.')
      data = snapshot.data()
      closed = data.closed === true
      if (!closed) throw new Error('Could not finalize the archived challenge.')
    }
    let participants: ChallengeParticipant[]
    let runningCount = 0
    if (closed) {
      const entries = await getDocsFromServer(collection(reference, 'participants'))
      participants = rankChallengeScores(entries.docs.map((entry) => {
        const participant = entry.data()
        const bestAttempt: unknown = participant.bestAttempt
        const lastGameId: unknown = participant.lastGameId
        if (typeof participant.username !== 'string' || !Number.isInteger(participant.attempts)
          || !(participant.highScore === null || (typeof participant.highScore === 'number' && Number.isFinite(participant.highScore)))
          || !(bestAttempt === undefined || bestAttempt === null
            || (typeof bestAttempt === 'number' && Number.isInteger(bestAttempt)
              && bestAttempt >= 1 && bestAttempt <= participant.attempts))
          || !(lastGameId === undefined || lastGameId === null
            || (typeof lastGameId === 'string' && lastGameId.length > 0))
          || !(participant.turn === null || typeof participant.turn === 'number')) {
          throw new Error('Invalid challenge participant data.')
        }
        const bestAt = challengeCompletionTime(participant.bestAt)
        return {
          id: entry.id, username: participant.username, attempts: participant.attempts,
          highScore: participant.highScore, turn: participant.turn, bestAt,
          bestAttempt: bestAttempt ?? null, lastGameId: lastGameId ?? null, isRunning: false
        }
      }))
    } else {
      const call = httpsCallable<{ code: string }, ChallengeLeaderboard>(functions, 'getChallengeLeaderboard')
      const leaderboard = (await call({ code })).data
      if (leaderboard.closed) {
        if (retryOnChange) return load(code, false)
        throw new Error('The challenge changed while loading. Please refresh.')
      }
      participants = leaderboard.participants
      if (participants.some(player => player.bestAttempt === undefined)) {
        const entries = await getDocsFromServer(collection(reference, 'participants'))
        const saved = new Map(entries.docs.map(entry => [entry.id, entry.data()]))
        participants = participants.map((player) => {
          if (player.bestAttempt !== undefined) return player
          if (player.isRunning) return { ...player, bestAttempt: null, lastGameId: null }
          const entry = saved.get(player.id)
          if (!entry || entry.attempts !== player.attempts || entry.highScore !== player.highScore
            || entry.turn !== player.turn || challengeCompletionTime(entry.bestAt) !== player.bestAt) {
            throw new Error('The challenge changed while loading. Please refresh.')
          }
          const bestAttempt: unknown = entry.bestAttempt
          const lastGameId: unknown = entry.lastGameId
          if (!(bestAttempt == null || (typeof bestAttempt === 'number' && Number.isInteger(bestAttempt)
            && bestAttempt >= 1 && bestAttempt <= player.attempts))
            || !(lastGameId == null || (typeof lastGameId === 'string' && lastGameId.length > 0))) {
            throw new Error('Invalid challenge participant data.')
          }
          return { ...player, bestAttempt: bestAttempt ?? null, lastGameId: lastGameId ?? null }
        })
      }
      runningCount = leaderboard.runningCount
    }
    return {
      challenge: {
        code, name: data.name, ownerId: data.ownerId, configId: data.configId, maxAttempts: data.maxAttempts,
        closed, winnerId: data.winnerId ?? null,
      },
      participants,
      runningCount
    }
  }

  async function list() {
    const { db, uid } = services()
    const entries = await getDocsFromServer(collection(db, 'players', uid, 'challenges'))
    return Promise.all(entries.docs.map(entry => load(entry.id)))
  }

  function playerId() {
    return services().uid
  }

  return { create, createFromSeed, start, close, load, list, playerId }
}
