import { expect, it, vi } from 'vitest'
import type { User } from 'firebase/auth'
import { initAuthListener, prepareUserSession } from '../auth'
import { useAuthStore } from '../../store/authStore'
import { useDashboardStore } from '../../store/dashboardStore'
import { useProfileStore } from '../../store/profileStore'
import { useWorkoutStore } from '../../store/workoutStore'

let notify: (user: User | null) => void
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, handler: typeof notify) => { notify = handler; return () => {} },
}))
vi.mock('../firebaseAuth', () => ({ auth: { currentUser: null } }))
vi.mock('../firestoreLease', () => ({ retireDeadFirestoreTab: async () => {} }))
vi.mock('../userProfile', () => ({ getProfile: async () => null }))

it('clears private data before publishing a different user, including after a late first sign-in', async () => {
  const stop = initAuthListener()
  notify(null)
  const first = { uid: 'a' } as User
  notify(first)
  await prepareUserSession()
  await vi.dynamicImportSettled()
  useDashboardStore.getState().setSnapshot(first.uid, { workouts: [], streak: 7 })
  useWorkoutStore.getState().startWorkout()
  const capture = () => ({
    profile: useProfileStore.getState().profileUid,
    dashboard: useDashboardStore.getState().uid,
    workout: useWorkoutStore.getState().active?.sessionId,
  })
  const before = capture()
  expect(before).toEqual({ profile: 'a', dashboard: 'a', workout: expect.any(String) })
  notify({ ...first })
  expect(capture()).toEqual(before)

  const changes: ReturnType<typeof capture>[] = []
  const unsubscribe = useAuthStore.subscribe((now, previous) => {
    if (now.user?.uid !== previous.user?.uid) changes.push(capture())
  })
  notify({ uid: 'b' } as User)
  useWorkoutStore.getState().startWorkout()
  notify(null)
  unsubscribe()
  stop()
  const cleared = { profile: null, dashboard: null, workout: undefined }
  expect(changes).toEqual([cleared, cleared])
})

it('starts the private profile only for a current sign-in and keeps the loaded profile on reentry', async () => {
  const stop = initAuthListener()
  notify({ uid: 'a' } as User)
  const pending = prepareUserSession()
  notify(null)
  await pending
  expect(useProfileStore.getState().profileUid).toBeNull()

  notify({ uid: 'b' } as User)
  await prepareUserSession()
  expect(useProfileStore.getState().profileUid).toBe('b')
  const profile = { displayName: 'B', primaryGoal: 'strength', units: 'kg', weeklyGoal: 3, createdAt: 1 } as const
  useProfileStore.getState().setProfile('b', profile)
  await prepareUserSession()
  expect(useProfileStore.getState().profile).toEqual(profile)
  notify(null)
  stop()
})
