import { retireDeadFirestoreTab } from './firestoreLease'
import { resetUserCaches } from './userCacheReset'
import { useDashboardStore } from '../store/dashboardStore'
import { useProfileStore } from '../store/profileStore'
import { useWorkoutStore } from '../store/workoutStore'

export const ready = retireDeadFirestoreTab()

if (import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true' && typeof window !== 'undefined') {
  void import('./emulatorTestBridge').then(({ installEmulatorTestBridge }) => {
    installEmulatorTestBridge()
  })
}

export function prepareProfile(uid: string) {
  const { profileUid, loadProfile } = useProfileStore.getState()
  if (uid !== profileUid) void loadProfile(uid)
}

export function clearUserState() {
  resetUserCaches()
  useWorkoutStore.getState().clearWorkout()
  useDashboardStore.getState().clearSnapshot()
  useProfileStore.getState().resetProfile()
}
