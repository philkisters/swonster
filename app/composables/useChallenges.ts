import { getApps } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { collection, doc, getDocFromServer, getDocsFromServer, getFirestore } from 'firebase/firestore'
import { getFunctions, httpsCallable } from 'firebase/functions'
import { challengeCompletionTime, rankChallengeScores } from '~~/game/challengeRanking'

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

  async function load(code: string): Promise<{ challenge: Challenge, participants: ChallengeParticipant[] }> {
    const { db } = services()
    if (!/^[A-Z0-9]{8}$/.test(code)) throw new Error('Enter an eight-character challenge code.')
    const reference = doc(db, 'challenges', code)
    let [snapshot, entries] = await Promise.all([
      getDocFromServer(reference),
      getDocsFromServer(collection(reference, 'participants'))
    ])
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
      ;[snapshot, entries] = await Promise.all([
        getDocFromServer(reference),
        getDocsFromServer(collection(reference, 'participants'))
      ])
      if (!snapshot.exists()) throw new Error('Challenge no longer exists.')
      data = snapshot.data()
      closed = data.closed === true
      if (!closed) throw new Error('Could not finalize the archived challenge.')
    }
    const participants = rankChallengeScores(entries.docs.map((entry) => {
      const participant = entry.data()
      if (typeof participant.username !== 'string' || !Number.isInteger(participant.attempts)
        || !(participant.highScore === null || (typeof participant.highScore === 'number' && Number.isFinite(participant.highScore)))
        || !(participant.turn === null || typeof participant.turn === 'number')) {
        throw new Error('Invalid challenge participant data.')
      }
      const bestAt = challengeCompletionTime(participant.bestAt)
      return { id: entry.id, username: participant.username, attempts: participant.attempts, highScore: participant.highScore, turn: participant.turn, bestAt }
    }))
    return {
      challenge: {
        code, name: data.name, ownerId: data.ownerId, configId: data.configId, maxAttempts: data.maxAttempts,
        closed, winnerId: data.winnerId ?? null,
      },
      participants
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
