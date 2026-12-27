import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  type UserCredential,
} from 'firebase/auth'
import { auth } from './firebaseAuth'
import { claimLandingPlan, clearGuestLandingPlan, readLandingPlan } from './landingPlanStorage'

export { getAuthErrorMessage } from '../shared/authErrors'
import { useAuthStore } from '../store/authStore'

async function withLandingPlan(credentials: Promise<UserCredential>) {
  const text = readLandingPlan()
  const result = await credentials
  if (text) claimLandingPlan(result.user.uid, text)
  return result
}

export function registerUser(email: string, password: string) {
  return withLandingPlan(createUserWithEmailAndPassword(auth, email, password))
}

export function loginUser(email: string, password: string) {
  return withLandingPlan(signInWithEmailAndPassword(auth, email, password))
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

    if (previousUid !== nextUid) {
      if (previousUid) clearGuestLandingPlan()
      clearUserState?.()
    }
    previousUid = nextUid
    setUser(user)
    setLoading(false)
  })
  return unsubscribe
}
