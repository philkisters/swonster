import { onIdTokenChanged } from 'firebase/auth'
import type { Auth } from 'firebase/auth'

export function observeAdminAccess(auth: Auth, onChange: (isAdmin: boolean) => void, onError: (cause: unknown) => void): () => void {
  let version = 0
  const unsubscribe = onIdTokenChanged(auth, (user) => {
    const currentVersion = ++version
    onChange(false)
    if (!user) return
    void user.getIdTokenResult().then((token) => {
      if (currentVersion === version) {
        onChange(token.claims.admin === true && token.signInProvider === 'google.com')
      }
    }).catch((cause: unknown) => {
      if (currentVersion === version) onError(cause)
    })
  }, (cause) => {
    version++
    onChange(false)
    onError(cause)
  })

  return () => {
    version++
    unsubscribe()
  }
}
