import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth'
import { auth } from './firebaseAuth'

export { getAuthErrorMessage } from '../shared/authErrors'
import { useAuthStore } from '../store/authStore'

export function registerUser(email: string, password: string) {
  return createUserWithEmailAndPassword(auth, email, password)
}

export function loginUser(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email, password)
}

export function resetPassword(email: string) {
  return sendPasswordResetEmail(auth, email)
}

export function logoutUser() {
  return signOut(auth)
}

// The SDK's local key is only a preload hint. Access still waits for onAuthStateChanged.
export function mayHaveSavedSession() {
  try {
    return `firebase:authUser:${auth.app.options.apiKey}:${auth.app.name}` in localStorage
  } catch {
    return false
  }
}

let clearUserState: (() => void) | undefined

export async function prepareUserSession() {
  const session = await import('./userSession')
  clearUserState = session.clearUserState
  await session.ready
  const { user, loading } = useAuthStore.getState()
  if (user && !loading) session.prepareProfile(user.uid)
}

let unsubscribe: (() => void) | null = null

export function initAuthListener() {
  if (unsubscribe) unsubscribe()
  const { setUser, setLoading } = useAuthStore.getState()
  let previousUid: string | null = auth.currentUser?.uid ?? null
  unsubscribe = onAuthStateChanged(auth, (user) => {
    const nextUid = user?.uid ?? null

    if (previousUid !== nextUid) clearUserState?.()
    previousUid = nextUid
    setUser(user)
    setLoading(false)
  })
  return unsubscribe
}
