import { useMemo, useSyncExternalStore } from 'react'
import { pendingFinishSnapshot, subscribeWorkoutClosure } from '../lib/workoutClosureIntent'

export function usePendingFinish(uid?: string) {
  const read = useMemo(() => pendingFinishSnapshot(uid), [uid])
  return useSyncExternalStore(subscribeWorkoutClosure, read)
}
