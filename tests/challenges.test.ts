import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChallenges } from '../app/composables/useChallenges'

const mocks = vi.hoisted(() => ({
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  call: vi.fn(),
  callable: vi.fn(),
}))

vi.mock('firebase/app', () => ({ getApps: () => [{}] }))
vi.mock('firebase/auth', () => ({ getAuth: () => ({ currentUser: { uid: 'player' } }) }))
vi.mock('firebase/functions', () => ({
  getFunctions: () => ({}),
  httpsCallable: (_functions: unknown, name: string) => {
    mocks.callable(name)
    return mocks.call
  },
}))
vi.mock('firebase/firestore', () => ({
  getFirestore: () => ({}),
  doc: (parent: { path?: string }, ...parts: string[]) => ({ path: [parent.path, ...parts].filter(Boolean).join('/') }),
  collection: (parent: { path?: string }, ...parts: string[]) => ({ path: [parent.path, ...parts].filter(Boolean).join('/') }),
  getDocFromServer: mocks.getDoc,
  getDocsFromServer: mocks.getDocs,
}))

const challenge = { name: 'Friends', ownerId: 'player', configId: 'mode', maxAttempts: 3, closed: false }
const snapshot = (data: Record<string, unknown>) => ({ exists: () => true, data: () => data })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getDoc.mockImplementation(async (ref: { path: string }) =>
    snapshot(ref.path === 'configs/mode' ? {} : challenge))
})

describe('challenge loading', () => {
  it('uses the server-ranked running scores and game count for an open challenge', async () => {
    const participants = [{
      id: 'player', username: 'Player', attempts: 1, highScore: 50, turn: 3,
      bestAt: null, bestAttempt: 1, lastGameId: null, isRunning: true,
    }]
    mocks.call.mockResolvedValue({ data: { closed: false, participants, runningCount: 2 } })
    const result = await useChallenges().load('ABCD1234')
    expect(result.participants).toEqual(participants)
    expect(result.runningCount).toBe(2)
    expect(mocks.callable).toHaveBeenCalledWith('getChallengeLeaderboard')
    expect(mocks.call).toHaveBeenCalledWith({ code: 'ABCD1234' })
    expect(mocks.getDocs).not.toHaveBeenCalled()
  })

  it('loads the saved best attempt when an older leaderboard omits it', async () => {
    mocks.call.mockResolvedValue({ data: {
      closed: false, runningCount: 0,
      participants: [{ id: 'player', username: 'Player', attempts: 3, highScore: 50, turn: 3, bestAt: 100, isRunning: false }],
    } })
    mocks.getDocs.mockResolvedValue({ docs: [{
      id: 'player',
      data: () => ({
        attempts: 3, highScore: 50, turn: 3, bestAt: { seconds: 0, nanoseconds: 100_000_000 },
        bestAttempt: 1, lastGameId: 'best-game',
      }),
    }] })

    const result = await useChallenges().load('ABCD1234')
    expect(result.participants[0]).toMatchObject({ attempts: 3, bestAttempt: 1, lastGameId: 'best-game' })
  })

  it('does not associate a best attempt with a different leaderboard score', async () => {
    mocks.call.mockResolvedValue({ data: {
      closed: false, runningCount: 0,
      participants: [{ id: 'player', username: 'Player', attempts: 3, highScore: 50, turn: 3, bestAt: 100, isRunning: false }],
    } })
    mocks.getDocs.mockResolvedValue({ docs: [{
      id: 'player',
      data: () => ({
        attempts: 3, highScore: 60, turn: 3, bestAt: { seconds: 0, nanoseconds: 100_000_000 },
        bestAttempt: 2, lastGameId: 'newer-game',
      }),
    }] })

    await expect(useChallenges().load('ABCD1234')).rejects.toThrow('The challenge changed while loading. Please refresh.')
  })

  it('reloads finished scores if the challenge closes while the leaderboard is loading', async () => {
    mocks.getDoc.mockImplementation(async (ref: { path: string }) => {
      if (ref.path === 'configs/mode') return snapshot({})
      return snapshot(mocks.getDoc.mock.calls.filter(([arg]) => arg.path === 'challenges/ABCD1234').length === 1
        ? challenge
        : { ...challenge, closed: true, winnerId: 'player' })
    })
    mocks.call.mockResolvedValue({ data: { closed: true, participants: [], runningCount: 0 } })
    mocks.getDocs.mockResolvedValue({ docs: [{
      id: 'player',
      data: () => ({
        username: 'Player', attempts: 3, highScore: 40, turn: 2, bestAt: null,
        bestAttempt: 2, lastGameId: 'best-game',
      }),
    }] })
    const result = await useChallenges().load('ABCD1234')
    expect(result.challenge.closed).toBe(true)
    expect(result.participants).toEqual([
      {
        id: 'player', username: 'Player', attempts: 3, highScore: 40, turn: 2,
        bestAt: null, bestAttempt: 2, lastGameId: 'best-game', isRunning: false,
      },
    ])
    expect(result.runningCount).toBe(0)
  })

  it('surfaces leaderboard errors instead of showing stale finished scores', async () => {
    mocks.call.mockRejectedValue(new Error('Leaderboard unavailable'))
    await expect(useChallenges().load('ABCD1234')).rejects.toThrow('Leaderboard unavailable')
  })
})
