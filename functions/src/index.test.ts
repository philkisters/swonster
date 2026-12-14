import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_GAME_CONFIG } from '../../game/config'

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  get: vi.fn(),
  doc: vi.fn(),
  onCall: vi.fn((_options: unknown, handler: (request: unknown) => Promise<unknown>) => handler)
}))

vi.mock('firebase-admin/app', () => ({ initializeApp: vi.fn() }))
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: () => ({ doc: mocks.doc }),
    runTransaction: async (callback: (transaction: unknown) => Promise<unknown>) => {
      const updates: Promise<unknown>[] = []
      const result = await callback({ get: mocks.get, update: (...args: unknown[]) => { updates.push(mocks.update(...args)) } })
      await Promise.all(updates)
      return result
    },
  })
}))
vi.mock('firebase-functions/v2/https', async (importOriginal) => ({
  ...await importOriginal<typeof import('firebase-functions/v2/https')>(),
  onCall: mocks.onCall
}))

await import('./index')

const handler = mocks.onCall.mock.calls[0]![1]
const archiveHandler = mocks.onCall.mock.calls[1]![1]
const admin = { uid: 'admin', token: { admin: true, firebase: { sign_in_provider: 'google.com' } } }
const valid = { id: 'daily-1', name: 'Daily', rules: DEFAULT_GAME_CONFIG }

beforeEach(() => {
  mocks.create.mockReset().mockResolvedValue(undefined)
  mocks.update.mockReset().mockResolvedValue(undefined)
  mocks.get.mockReset().mockResolvedValue({ exists: true, data: () => ({ archived: false }) })
  mocks.doc.mockReset().mockReturnValue({ create: mocks.create, update: mocks.update })
})

describe('admin config archiving', () => {
  it('requires a Google admin and validates the requested state', async () => {
    await expect(archiveHandler({ data: { id: 'daily-1', archived: true } }))
      .rejects.toMatchObject({ code: 'unauthenticated' })
    await expect(archiveHandler({ auth: { ...admin, token: { ...admin.token, admin: false } }, data: { id: 'daily-1', archived: true } }))
      .rejects.toMatchObject({ code: 'permission-denied' })
    await expect(archiveHandler({ auth: admin, data: { id: 'daily-1', archived: 'true' } }))
      .rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(archiveHandler({ auth: admin, data: { id: '../bad', archived: true } }))
      .rejects.toMatchObject({ code: 'invalid-argument' })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('archives and restores only the status field and fails for missing configs', async () => {
    await expect(archiveHandler({ auth: admin, data: { id: 'daily-1', archived: true } }))
      .resolves.toEqual({ id: 'daily-1', archived: true })
    expect(mocks.doc).toHaveBeenCalledWith('daily-1')
    expect(mocks.update).toHaveBeenCalledWith(expect.anything(), { archived: true, challengeEpoch: 1 })
    await expect(archiveHandler({ auth: admin, data: { id: 'daily-1', archived: false } }))
      .resolves.toEqual({ id: 'daily-1', archived: false })
    expect(mocks.update).toHaveBeenLastCalledWith(expect.anything(), { archived: false })
    mocks.update.mockRejectedValueOnce({ code: 5 })
    await expect(archiveHandler({ auth: admin, data: { id: 'missing', archived: true } }))
      .rejects.toMatchObject({ code: 'not-found' })
  })

  it('advances the challenge epoch on archive and restore, but not repeated requests', async () => {
    mocks.get.mockResolvedValueOnce({ exists: true, data: () => ({ archived: false, challengeEpoch: 2 }) })
    await archiveHandler({ auth: admin, data: { id: 'daily-1', archived: true } })
    expect(mocks.update).toHaveBeenLastCalledWith(expect.anything(), { archived: true, challengeEpoch: 3 })
    mocks.get.mockResolvedValueOnce({ exists: true, data: () => ({ archived: true, challengeEpoch: 3 }) })
    await archiveHandler({ auth: admin, data: { id: 'daily-1', archived: false } })
    expect(mocks.update).toHaveBeenLastCalledWith(expect.anything(), { archived: false, challengeEpoch: 4 })
    mocks.get.mockResolvedValueOnce({ exists: true, data: () => ({ archived: false, challengeEpoch: 4 }) })
    await archiveHandler({ auth: admin, data: { id: 'daily-1', archived: false } })
    expect(mocks.update).toHaveBeenLastCalledWith(expect.anything(), { archived: false })
  })
})

describe('admin config publishing', () => {
  it('rejects unauthenticated, non-admin and anonymous requests', async () => {
    await expect(handler({ data: valid })).rejects.toMatchObject({ code: 'unauthenticated' })
    await expect(handler({ data: valid, auth: { ...admin, token: { ...admin.token, admin: false } } }))
      .rejects.toMatchObject({ code: 'permission-denied' })
    await expect(handler({ data: valid, auth: { ...admin, token: { ...admin.token, firebase: { sign_in_provider: 'anonymous' } } } }))
      .rejects.toMatchObject({ code: 'permission-denied' })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('validates input on the server before creating a document', async () => {
    await expect(handler({ auth: admin, data: { ...valid, id: '__legacy__' } }))
      .rejects.toMatchObject({ code: 'invalid-argument' })
    await expect(handler({ auth: admin, data: { ...valid, rules: { ...valid.rules, boardWidth: 2 } } }))
      .rejects.toMatchObject({ code: 'invalid-argument', message: expect.stringContaining('rules.boardWidth') })
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('creates new configs and refuses an existing ID', async () => {
    await expect(handler({ auth: admin, data: valid })).resolves.toEqual({ id: 'daily-1' })
    expect(mocks.doc).toHaveBeenCalledWith('daily-1')
    expect(mocks.create).toHaveBeenCalledWith({ name: 'Daily', rules: DEFAULT_GAME_CONFIG })
    mocks.create.mockRejectedValueOnce({ code: 6 })
    await expect(handler({ auth: admin, data: valid })).rejects.toMatchObject({ code: 'already-exists' })
  })

  it('publishes curve-based rules with omitted or null legacy spawn settings', async () => {
    await expect(handler({ auth: admin, data: valid })).resolves.toEqual({ id: 'daily-1' })
    const rules = { ...valid.rules, enemyTierProgression: null, enemyTierUnlockPlayerTier: null }
    await expect(handler({ auth: admin, data: { ...valid, rules } })).resolves.toEqual({ id: 'daily-1' })
    expect(mocks.create).toHaveBeenLastCalledWith({ name: 'Daily', rules })
  })
})
