import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Auth } from 'firebase/auth'
import { observeAdminAccess } from '../app/utils/observeAdminAccess'

const firebase = vi.hoisted(() => ({
  listener: undefined as ((user: { getIdTokenResult: () => Promise<{ claims: { admin: unknown }, signInProvider: string }> } | null) => void) | undefined,
  unsubscribe: vi.fn()
}))

vi.mock('firebase/auth', () => ({
  onIdTokenChanged: vi.fn((_auth: unknown, callback: NonNullable<typeof firebase.listener>) => {
    firebase.listener = callback
    return firebase.unsubscribe
  })
}))

const auth = {} as Auth

function listener() {
  if (!firebase.listener) throw new Error('Missing auth listener')
  return firebase.listener
}

function userWithToken(admin: unknown, signInProvider: string) {
  return {
    getIdTokenResult: vi.fn().mockResolvedValue({ claims: { admin }, signInProvider })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  firebase.listener = undefined
})

describe('admin access observer', () => {
  it.each([
    [true, 'google.com', true],
    [false, 'google.com', false],
    [true, 'password', false],
    ['true', 'google.com', false]
  ])('allows admin claim %s with provider %s: %s', async (admin, provider, allowed) => {
    const onChange = vi.fn()
    observeAdminAccess(auth, onChange, vi.fn())
    listener()(userWithToken(admin, provider))
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2))
    expect(onChange).toHaveBeenLastCalledWith(allowed)
  })

  it.each(['sign-out', 'cleanup'])('ignores a token resolved after %s', async (action) => {
    let resolveToken!: (token: { claims: { admin: boolean }, signInProvider: string }) => void
    const token = new Promise<{ claims: { admin: boolean }, signInProvider: string }>((resolve) => {
      resolveToken = resolve
    })
    const user = { getIdTokenResult: () => token }
    const onChange = vi.fn()
    const stop = observeAdminAccess(auth, onChange, vi.fn())
    listener()(user)
    if (action === 'sign-out') listener()(null)
    else stop()
    resolveToken({ claims: { admin: true }, signInProvider: 'google.com' })
    await token
    expect(onChange).toHaveBeenCalledTimes(action === 'sign-out' ? 2 : 1)
    expect(onChange).toHaveBeenLastCalledWith(false)
    if (action === 'cleanup') expect(firebase.unsubscribe).toHaveBeenCalledOnce()
  })

  it('removes previously granted access on sign-out', async () => {
    const onChange = vi.fn()
    observeAdminAccess(auth, onChange, vi.fn())
    listener()(userWithToken(true, 'google.com'))
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith(true))
    listener()(null)
    expect(onChange).toHaveBeenLastCalledWith(false)
  })

  it('reports token failures without granting access', async () => {
    const failure = new Error('token failed')
    const user = { getIdTokenResult: vi.fn().mockRejectedValue(failure) }
    const onChange = vi.fn()
    const onError = vi.fn()
    observeAdminAccess(auth, onChange, onError)
    listener()(user)
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(failure))
    expect(onChange).toHaveBeenLastCalledWith(false)
  })
})
