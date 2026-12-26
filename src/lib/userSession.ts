import { retireDeadFirestoreTab } from './firestoreLease'
import { useDashboardStore } from '../store/dashboardStore'
import { useProfileStore } from '../store/profileStore'
import { useWorkoutStore } from '../store/workoutStore'

export const ready = retireDeadFirestoreTab()

if (import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true' && typeof window !== 'undefined') {
  void import('./emulatorTestBridge').then(({ installEmulatorTestBridge }) => {
    installEmulatorTestBridge()
  })
}

export function clearUserState() {
  useWorkoutStore.getState().clearWorkout()
  useDashboardStore.getState().clearSnapshot()
  useProfileStore.getState().resetProfile()
}
