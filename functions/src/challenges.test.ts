import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_GAME_CONFIG } from '../../game/config'
import { parseAvailableConfig } from '../../game/configValidation'
import { createInitialState, createSpawnHistory } from '../../game/initialState'
import { persistedGameStateSchema } from '../../game/stateValidation'

type MockRef = { path: string, id: string | undefined }
type MockCollection = { path: string, field?: string, value?: unknown, group?: boolean, filters?: Array<{ field: string, value: unknown }> }
type MockRequest = { auth?: { uid: string }, data: unknown }
type MockEvent = {
  params: { playerId?: string, configId?: string }
  data: { before: { data: () => Record<string, unknown> }, after: { data: () => Record<string, unknown>, updateTime?: { seconds: number, nanoseconds: number } } }
}
type MockTransaction = {
  get: (ref: MockRef | MockCollection) => Promise<unknown>
  create: (ref: MockRef, data: Record<string, unknown>) => void
  set: (ref: MockRef, data: Record<string, unknown>) => void
  update: (ref: MockRef, data: Record<string, unknown>) => void
}
const mocks = vi.hoisted(() => ({
  handlers: [] as Array<(request: MockRequest) => Promise<{ code: string, gameId: string }>>,
  triggers: [] as Array<(event: MockEvent) => Promise<void>>,
  documents: new Map<string, Record<string, unknown>>(),
  nextId: 0,
}))

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }))
vi.mock('firebase-admin/firestore', () => {
  function reference(path: string) {
    return {
      path,
      id: path.split('/').at(-1),
      collection: (name: string) => collection(`${path}/${name}`),
    }
  }
  function collection(path: string) {
    return {
      path,
      doc: (id?: string) => reference(`${path}/${id ?? `game${++mocks.nextId}`}`),
      where: (field: string, _operator: string, value: unknown) => ({
        path, field, value, get: async () => query({ path, field, value }),
      }),
    }
  }
  function collectionGroup(path: string, filters: Array<{ field: string, value: unknown }> = []) {
    return {
      path, group: true, filters,
      where: (field: string, _operator: string, value: unknown) => collectionGroup(path, [...filters, { field, value }]),
    }
  }
  function query(source: MockCollection) {
    const docs = [...mocks.documents.entries()]
      .filter(([path, data]) => (source.group
        ? path.split('/').at(-2) === source.path && (source.filters ?? []).every(filter => data[filter.field] === filter.value)
        : path.startsWith(`${source.path}/`) && !path.slice(source.path.length + 1).includes('/')
          && (!source.field || data[source.field] === source.value)))
      .map(([path, data]) => ({ id: path.split('/').at(-1), ref: reference(path), data: () => data }))
    return { docs }
  }
  return {
    getFirestore: () => ({
      collection,
      collectionGroup,
      runTransaction: async (callback: (transaction: MockTransaction) => Promise<unknown>) => {
        const writes: Array<() => void> = []
        const transaction = {
          get: async (ref: MockRef | MockCollection) => 'id' in ref
            ? ({
                ref, id: ref.id, exists: mocks.documents.has(ref.path),
                data: () => mocks.documents.get(ref.path),
                updateTime: { seconds: 0, nanoseconds: 100_000_000 },
              })
            : query(ref),
          create: (ref: ReturnType<typeof reference>, data: Record<string, unknown>) => {
            writes.push(() => mocks.documents.set(ref.path, data))
          },
          set: (ref: ReturnType<typeof reference>, data: Record<string, unknown>, options?: { merge: boolean }) => {
            writes.push(() => mocks.documents.set(ref.path, options?.merge ? { ...mocks.documents.get(ref.path), ...data } : data))
          },
          update: (ref: ReturnType<typeof reference>, data: Record<string, unknown>) => {
            writes.push(() => mocks.documents.set(ref.path, { ...mocks.documents.get(ref.path), ...data }))
          },
        }
        const result = await callback(transaction)
        writes.forEach(write => write())
        return result
      },
    }),
  }
})
vi.mock('firebase-functions/v2/https', async (importOriginal) => ({
  ...await importOriginal<typeof import('firebase-functions/v2/https')>(),
  onCall: (_options: unknown, handler: (request: MockRequest) => Promise<{ code: string, gameId: string }>) => {
    mocks.handlers.push(handler)
    return handler
  },
}))
vi.mock('firebase-functions/v2/firestore', () => ({
  onDocumentUpdated: (_options: unknown, handler: (event: MockEvent) => Promise<void>) => {
    mocks.triggers.push(handler)
    return handler
  },
}))

await import('./index')
const create = mocks.handlers[2]!
const start = mocks.handlers[3]!
const trigger = mocks.triggers[0]!
const archiveTrigger = mocks.triggers[1]!
const close = mocks.handlers[4]!
const finalizeArchived = mocks.handlers[5]!
const leaderboard = mocks.handlers[6]!
const request = (uid: string, data: unknown) => ({ auth: { uid }, data })

beforeEach(() => {
  mocks.documents.clear()
  mocks.nextId = 0
  mocks.documents.set('configs/mode', { name: 'Mode', rules: DEFAULT_GAME_CONFIG })
  mocks.documents.set('players/owner', { username: 'Owner', activeGameId: null })
  mocks.documents.set('players/friend', { username: 'Friend', activeGameId: null })
  mocks.documents.set('players/owner/games/source', {
    status: 'game-over', configId: 'mode', initialSeed: 42, highScore: 100, turn: 8, username: 'Owner',
  })
})

describe('challenges', () => {
  it('creates a challenge from the completed game and counts the creator’s score and attempt', async () => {
    const { code } = await create(request('owner', { gameId: 'source', name: ' Friends ', maxAttempts: 1 }))
    expect(code).toMatch(/^[A-Z0-9]{8}$/)
    expect(mocks.documents.get(`challenges/${code}`)).toMatchObject({
      name: 'Friends', ownerId: 'owner', configId: 'mode', initialSeed: 42, maxAttempts: 1,
    })
    expect(mocks.documents.get(`challenges/${code}/participants/owner`)).toMatchObject({
      attempts: 1, highScore: 100, bestAttempt: 1, lastGameId: 'source',
    })
    await expect(start(request('owner', { code }))).rejects.toMatchObject({ code: 'resource-exhausted' })
  })

  it('creates a seeded challenge without consuming an attempt and starts it with the hashed seed', async () => {
    const data = { configId: 'mode', seed: 'hello', name: ' Seeded ', maxAttempts: 1 }
    const { code } = await create(request('owner', data))
    const second = await create(request('friend', data))
    expect(mocks.documents.get(`challenges/${code}`)).toMatchObject({
      name: 'Seeded', ownerId: 'owner', configId: 'mode', initialSeed: 0x2cf24dba, maxAttempts: 1,
    })
    expect(mocks.documents.get(`challenges/${second.code}`)?.initialSeed).toBe(0x2cf24dba)
    expect(mocks.documents.get(`players/owner/challenges/${code}`)).toEqual({ owner: true })
    expect(mocks.documents.has(`challenges/${code}/participants/owner`)).toBe(false)
    const first = await start(request('owner', { code }))
    expect(mocks.documents.get(`players/owner/games/${first.gameId}`)).toMatchObject({
      initialSeed: 0x2cf24dba, challengeId: code, challengeAttempt: 1,
      state: persistedGameStateSchema.parse(createInitialState(0x2cf24dba)),
    })
    expect(mocks.documents.get(`challenges/${code}/participants/owner`)).toMatchObject({ attempts: 1, highScore: null })
  })

  it('preserves arbitrary seed text, including whitespace and Unicode', async () => {
    const base = { configId: 'mode', name: 'Seeded', maxAttempts: null }
    const plain = await create(request('owner', { ...base, seed: '🐉' }))
    const spaced = await create(request('owner', { ...base, seed: ' 🐉\n' }))
    expect(mocks.documents.get(`challenges/${plain.code}`)?.initialSeed)
      .not.toBe(mocks.documents.get(`challenges/${spaced.code}`)?.initialSeed)
    await expect(create(request('owner', { ...base, seed: ' ' }))).resolves.toHaveProperty('code')
  })

  it('rejects invalid seeded challenge requests and unavailable modes', async () => {
    const base = { configId: 'mode', seed: 'seed', name: 'Seeded', maxAttempts: null }
    await expect(create(request('owner', { ...base, seed: '' }))).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(create(request('owner', { ...base, gameId: 'source' }))).rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(create(request('owner', { ...base, configId: 'missing' }))).rejects.toMatchObject({ code: 'failed-precondition' })
    await expect(create(request('missing', base))).rejects.toMatchObject({ code: 'failed-precondition' })
    mocks.documents.set('configs/mode', { name: 'Mode', rules: DEFAULT_GAME_CONFIG, archived: true })
    await expect(create(request('owner', base))).rejects.toMatchObject({ code: 'failed-precondition' })
  })

  it('closes or archives seeded challenges without completed scores', async () => {
    const data = { configId: 'mode', seed: 'seed', name: 'Seeded', maxAttempts: null }
    const manual = await create(request('owner', data))
    await start(request('friend', { code: manual.code }))
    await close(request('owner', { code: manual.code }))
    expect(mocks.documents.get(`challenges/${manual.code}`)).toMatchObject({ closed: true, winnerId: null })
    const archived = await create(request('owner', data))
    const automatic = await create(request('owner', data))
    mocks.documents.set('configs/mode', { name: 'Mode', rules: DEFAULT_GAME_CONFIG, archived: true, challengeEpoch: 1 })
    await finalizeArchived(request('friend', { code: archived.code }))
    expect(mocks.documents.get(`challenges/${archived.code}`)).toMatchObject({ closed: true, winnerId: null })
    await archiveTrigger({
      params: { configId: 'mode' },
      data: { before: { data: () => ({ challengeEpoch: 0 }) }, after: { data: () => ({ challengeEpoch: 1, archived: true }) } },
    })
    expect(mocks.documents.get(`challenges/${automatic.code}`)).toMatchObject({ closed: true, winnerId: null })
  })

  it('starts the same seed atomically, resumes without using an attempt and enforces the limit', async () => {
    const { code } = await create(request('owner', { gameId: 'source', name: 'Friends', maxAttempts: 1 }))
    const first = await start(request('friend', { code }))
    const config = parseAvailableConfig('mode', { name: 'Mode', rules: DEFAULT_GAME_CONFIG })
    const initial = createInitialState(42, config.rules)
    expect(mocks.documents.get(`players/friend/games/${first.gameId}`)).toMatchObject({
      initialSeed: 42, configId: 'mode', challengeId: code, status: 'active',
      state: persistedGameStateSchema.parse(initial), spawnHistory: createSpawnHistory(initial).slice(-7),
    })
    expect(await start(request('friend', { code }))).toEqual(first)
    expect(mocks.documents.get(`challenges/${code}/participants/friend`)?.attempts).toBe(1)
    mocks.documents.set('players/friend', { username: 'Friend', activeGameId: null })
    await expect(start(request('friend', { code }))).rejects.toMatchObject({ code: 'resource-exhausted' })
  })

  it('rejects invalid limits, unfinished games and archived modes', async () => {
    await expect(create(request('owner', { gameId: 'source', name: 'Friends', maxAttempts: 6 })))
      .rejects.toMatchObject({ code: 'invalid-argument' })
    mocks.documents.set('players/owner/games/source', { status: 'active' })
    await expect(create(request('owner', { gameId: 'source', name: 'Friends', maxAttempts: null })))
      .rejects.toMatchObject({ code: 'failed-precondition' })
    mocks.documents.set('players/owner/games/source', {
      status: 'game-over', configId: 'mode', initialSeed: 42, highScore: 100, turn: 8, username: 'Owner',
    })
    const { code } = await create(request('owner', { gameId: 'source', name: 'Friends', maxAttempts: null }))
    mocks.documents.set('configs/mode', { name: 'Mode', rules: DEFAULT_GAME_CONFIG, archived: true })
    await expect(start(request('friend', { code }))).rejects.toMatchObject({ code: 'failed-precondition' })
  })

  it('counts an abandoned attempt and allows another for an unlimited challenge', async () => {
    const { code } = await create(request('owner', { gameId: 'source', name: 'Friends', maxAttempts: null }))
    const first = await start(request('friend', { code }))
    const secondChallenge = await create(request('owner', { gameId: 'source', name: 'Other', maxAttempts: null }))
    await start(request('friend', { code: secondChallenge.code }))
    expect(mocks.documents.get(`players/friend/games/${first.gameId}`)?.status).toBe('aborted')
    const second = await start(request('friend', { code }))
    expect(second.gameId).not.toBe(first.gameId)
    expect(mocks.documents.get(`challenges/${code}/participants/friend`)?.attempts).toBe(2)
  })

  it('retains the best completed score across retries and ignores non-final updates', async () => {
    const { code } = await create(request('owner', { gameId: 'source', name: 'Friends', maxAttempts: null }))
    const first = await start(request('friend', { code }))
    mocks.documents.set(`players/friend/games/${first.gameId}`, {
      ...mocks.documents.get(`players/friend/games/${first.gameId}`), status: 'aborted',
    })
    mocks.documents.set('players/friend', { username: 'Friend', activeGameId: null })
    const second = await start(request('friend', { code }))
    expect(mocks.documents.get(`players/friend/games/${second.gameId}`)?.challengeAttempt).toBe(2)
    const update = (score: number, status = 'game-over') => trigger({
      params: { playerId: 'friend', gameId: second.gameId },
      data: {
        before: { data: () => ({ status: 'active' }) },
        after: { data: () => ({
          status, challengeId: code, challengeAttempt: 2, highScore: score, turn: 4, username: 'Friend',
        }) },
      },
    })
    await update(80)
    await update(20)
    await update(200, 'active')
    expect(mocks.documents.get(`challenges/${code}/participants/friend`)).toMatchObject({
      highScore: 80, turn: 4, bestAttempt: 2, lastGameId: second.gameId,
    })
    await update(120)
    expect(mocks.documents.get(`challenges/${code}/participants/friend`)?.highScore).toBe(120)
  })

  it('shows only each player’s best non-abandoned score and counts every running game', async () => {
    const { code } = await create(request('owner', { gameId: 'source', name: 'Friends', maxAttempts: null }))
    const owner = await start(request('owner', { code }))
    const friend = await start(request('friend', { code }))
    const ownerGame = `players/owner/games/${owner.gameId}`
    const friendGame = `players/friend/games/${friend.gameId}`
    mocks.documents.set(ownerGame, { ...mocks.documents.get(ownerGame), highScore: 90, turn: 3, state: { private: true } })
    mocks.documents.set(friendGame, { ...mocks.documents.get(friendGame), highScore: 80, turn: 4, state: { private: true } })
    mocks.documents.set('players/friend/games/abandoned', { challengeId: code, status: 'aborted', highScore: 999, turn: 8 })
    mocks.documents.set('players/friend/games/other', { challengeId: 'OTHER123', status: 'active', highScore: 999, turn: 8 })

    await expect(leaderboard(request('friend', { code }))).resolves.toEqual({
      closed: false, runningCount: 2,
      participants: [
        {
          id: 'owner', username: 'Owner', attempts: 2, highScore: 100, turn: 8,
          bestAttempt: 1, lastGameId: 'source', bestAt: 100, isRunning: false,
        },
        {
          id: 'friend', username: 'Friend', attempts: 1, highScore: 80, turn: 4,
          bestAttempt: 1, lastGameId: friend.gameId, bestAt: null, isRunning: true,
        },
      ],
    })
    mocks.documents.set(ownerGame, { ...mocks.documents.get(ownerGame), highScore: 100 })
    await expect(leaderboard(request('owner', { code }))).resolves.toMatchObject({
      participants: expect.arrayContaining([expect.objectContaining({ id: 'owner', highScore: 100, isRunning: false })]),
    })
    mocks.documents.set(friendGame, { ...mocks.documents.get(friendGame), highScore: 100 })
    await expect(leaderboard(request('owner', { code }))).resolves.toMatchObject({
      participants: [{ id: 'friend', isRunning: true }, { id: 'owner', isRunning: false }],
    })
    mocks.documents.set(friendGame, { ...mocks.documents.get(friendGame), highScore: 80 })
    mocks.documents.set(ownerGame, { ...mocks.documents.get(ownerGame), highScore: 150, turn: 6 })
    await expect(leaderboard(request('owner', { code }))).resolves.toMatchObject({
      participants: expect.arrayContaining([expect.objectContaining({ id: 'owner', highScore: 150, turn: 6, isRunning: true })]),
    })
    mocks.documents.set(ownerGame, { ...mocks.documents.get(ownerGame), status: 'aborted' })
    await expect(leaderboard(request('owner', { code }))).resolves.toMatchObject({
      runningCount: 1, participants: expect.arrayContaining([expect.objectContaining({ id: 'owner', highScore: 100, isRunning: false })]),
    })
  })

  it('does not expose running games after closure or without authentication', async () => {
    const { code } = await create(request('owner', { gameId: 'source', name: 'Friends', maxAttempts: null }))
    const active = await start(request('friend', { code }))
    const game = `players/friend/games/${active.gameId}`
    mocks.documents.set(game, { ...mocks.documents.get(game), highScore: 999, turn: 8 })
    await expect(leaderboard({ data: { code } })).rejects.toMatchObject({ code: 'unauthenticated' })
    await close(request('owner', { code }))
    await expect(leaderboard(request('friend', { code }))).resolves.toEqual({
      closed: true, runningCount: 0, participants: [],
    })
    expect(mocks.documents.get(`challenges/${code}`)).toMatchObject({ closed: true, winnerId: 'owner' })
  })

  it('only lets the owner close the challenge and freezes its winner and scores', async () => {
    const { code } = await create(request('owner', { gameId: 'source', name: 'Friends', maxAttempts: null }))
    await start(request('friend', { code }))
    mocks.documents.set(`challenges/${code}/participants/friend`, {
      username: 'Friend', attempts: 1, highScore: 100, turn: 9, bestAt: { seconds: 0, nanoseconds: 50_000_000 },
      bestAttempt: 1, lastGameId: 'best-game',
    })
    await expect(close(request('friend', { code }))).rejects.toMatchObject({ code: 'permission-denied' })
    await close(request('owner', { code }))
    expect(mocks.documents.get(`challenges/${code}`)).toMatchObject({ closed: true, winnerId: 'friend' })
    await expect(start(request('friend', { code }))).rejects.toMatchObject({ code: 'failed-precondition' })
    await trigger({
      params: { playerId: 'friend' },
      data: {
        before: { data: () => ({ status: 'active' }) },
        after: { data: () => ({ status: 'game-over', challengeId: code, highScore: 200, turn: 12, username: 'Friend' }) },
      },
    })
    expect(mocks.documents.get(`challenges/${code}/participants/friend`)?.highScore).toBe(100)
  })

  it('keeps an archived challenge closed after restoration and finalizes only older challenges', async () => {
    const { code } = await create(request('owner', { gameId: 'source', name: 'Old', maxAttempts: null }))
    mocks.documents.set('configs/mode', { name: 'Mode', rules: DEFAULT_GAME_CONFIG, archived: true, challengeEpoch: 1 })
    await expect(start(request('friend', { code }))).rejects.toMatchObject({ code: 'failed-precondition' })
    mocks.documents.set('configs/mode', { name: 'Mode', rules: DEFAULT_GAME_CONFIG, archived: false, challengeEpoch: 2 })
    const newer = await create(request('owner', { gameId: 'source', name: 'New', maxAttempts: null }))
    await expect(start(request('friend', { code }))).rejects.toMatchObject({ code: 'failed-precondition' })
    await archiveTrigger({
      params: { configId: 'mode' },
      data: { before: { data: () => ({ challengeEpoch: 0 }) }, after: { data: () => ({ challengeEpoch: 1, archived: true }) } },
    })
    expect(mocks.documents.get(`challenges/${code}`)).toMatchObject({ closed: true, winnerId: 'owner' })
    expect(mocks.documents.get(`challenges/${newer.code}`)?.closed).toBe(false)
  })

  it('finalizes a legacy archived challenge when viewed, but never closes an open one', async () => {
    const { code } = await create(request('owner', { gameId: 'source', name: 'Old', maxAttempts: null }))
    await expect(finalizeArchived(request('friend', { code }))).rejects.toMatchObject({ code: 'failed-precondition' })
    mocks.documents.set('configs/mode', { name: 'Mode', rules: DEFAULT_GAME_CONFIG, archived: true })
    await finalizeArchived(request('friend', { code }))
    expect(mocks.documents.get(`challenges/${code}`)).toMatchObject({ closed: true, winnerId: 'owner' })
  })
})
