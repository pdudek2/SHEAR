import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { usePathname, useRouter } from 'expo-router'

import type { ActiveSessionController } from './activeSessionController'
import { closureIntentStorage } from './fileSessionJournal'
import { apiBaseUrl, currentIdToken } from './firebase'
import { forgetReads } from './scopedRead'
import type { ActiveWorkout } from './session'
import {
  isClosureLocked,
  requestClosure,
  WorkoutClosureController,
  type FinishPreview,
  type ClosureChoice,
  type ClosureResult,
  type ClosureState,
} from './workoutClosure'

export type { ClosureState } from './workoutClosure'

const initialState: ClosureState = { status: 'loading' }

export function useWorkoutClosure(uid: string, savedSession: ActiveSessionController['savedSession'], unchangedSession: ActiveSessionController['unchangedSession']) {
  const pathname = usePathname()
  const router = useRouter()
  const [owned, setOwned] = useState<{ uid: string | null; state: ClosureState; completed: ClosureResult | null; preview: FinishPreview | null }>({
    uid: null,
    state: initialState,
    completed: null,
    preview: null,
  })
  const controller = useMemo(() => new WorkoutClosureController(
    uid,
    closureIntentStorage,
    // History, Progress and the library remember their last read; a finished or discarded workout changes them.
    (intent) => requestClosure(intent, { apiBaseUrl, getIdToken: () => currentIdToken(uid), fetch }).finally(forgetReads),
    (state, completed, preview) => setOwned({ uid, state, completed, preview }),
  ), [uid])

  useEffect(() => {
    void controller.start()
    return () => controller.dispose()
  }, [controller])

  const current = owned.uid === uid ? owned : { uid, state: initialState, completed: null, preview: null }
  useLayoutEffect(() => {
    if (current.preview || !('intent' in current.state)) return
    const sent = unchangedSession()
    if (sent) controller.recoverFinishPreview(sent)
  }, [controller, current.preview, current.state, unchangedSession])

  useEffect(() => {
    if (!current.completed) return
    const workoutId = controller.consumeFinishedNavigation(pathname === '/')
    // Like web, the saved workout replaces the closed session so Back never returns to it.
    if (workoutId) router.replace({ pathname: '/workout/[workoutId]', params: { workoutId, saved: '1' } })
  }, [controller, current.completed, pathname, router])

  const consumeDiscardNavigation = useCallback((activeId: string | null, focused: boolean) =>
    controller.consumeDiscardNavigation(activeId, focused), [controller])

  return {
    closure: current.state,
    consumeDiscardNavigation,
    completed: current.completed,
    preview: current.preview,
    locked: isClosureLocked(current.state),
    // The saved workout is about to replace the workout screen.
    handingOff: !!current.completed && pathname === '/' && controller.finishNavigationPending(),
    canEdit: () => controller.canEdit(),
    start: (choice: ClosureChoice, session: ActiveWorkout, requestedAt?: number) => controller.startClosure(choice, savedSession(session), requestedAt),
    retry: () => controller.retry(savedSession()),
    dismiss: () => controller.dismiss(),
  }
}
