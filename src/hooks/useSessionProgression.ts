import { useEffect, useMemo } from 'react'
import { createStore, useStore } from 'zustand'
import { readProgressionSessions } from '../lib/overloadService'
import { registerUserCacheReset } from '../lib/userCacheReset'
import { exerciseKey } from '../shared/compression'
import type { ProgressionSession } from '../shared/progression'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'
import type { WorkoutExercise } from '../store/workoutStore'

// Seeds Resume with the last loaded progression for this session so layout doesn't jump; every mount still refreshes.
let lastLoaded: { uid: string; sessionId: string; epoch: number; entries: Partial<Record<string, ProgressionSession[]>> } | null = null

export function clearSessionProgressionCache(): void {
  lastLoaded = null
}
registerUserCacheReset(clearSessionProgressionCache)

function createSessionProgressionHistory(uid: string | undefined, sessionId: string | undefined, resultsEpoch: number) {
  const seeded = uid && sessionId && lastLoaded?.uid === uid && lastLoaded.sessionId === sessionId && lastLoaded.epoch === resultsEpoch
    ? { ...lastLoaded.entries }
    : {}
  const data = createStore<Partial<Record<string, ProgressionSession[]>>>(() => seeded)
  const requested = new Set<string>()
  let active = true
  let runId = 0

  function activate() {
    active = true
  }

  function deactivate() {
    active = false
    runId += 1
    requested.clear()
  }

  function load(exercise: WorkoutExercise) {
    const key = exerciseKey(exercise)
    if (!active || !uid || !sessionId || requested.has(key)) return
    requested.add(key)
    const epoch = resultsEpoch
    const requestRunId = runId
    const isCurrent = () => active
      && runId === requestRunId
      && useAuthStore.getState().user?.uid === uid
      && useDashboardStore.getState().resultsEpoch === epoch

    readProgressionSessions(uid, exercise.exerciseId, exercise.exerciseSource).then(
      (sessions) => {
        if (!isCurrent()) return
        data.setState({ [key]: sessions })
        if (!lastLoaded || lastLoaded.uid !== uid || lastLoaded.sessionId !== sessionId || lastLoaded.epoch !== epoch) {
          lastLoaded = { uid, sessionId, epoch, entries: {} }
        }
        lastLoaded.entries[key] = sessions
      },
      (error) => {
        if (!isCurrent()) return
        console.error('[overloadService] query failed', error)
        requested.delete(key)
        if (lastLoaded?.uid === uid && lastLoaded.sessionId === sessionId && lastLoaded.epoch === epoch) {
          delete lastLoaded.entries[key]
        }
        data.setState({ [key]: undefined })
      },
    )
  }

  return { data, load, activate, deactivate, historyFor: (exercise: WorkoutExercise) => data.getState()[exerciseKey(exercise)] }
}

export function useSessionProgression(uid: string | undefined, sessionId: string | undefined, panel: WorkoutExercise | null) {
  const resultsEpoch = useDashboardStore((state) => state.resultsEpoch)
  const history = useMemo(
    () => createSessionProgressionHistory(uid, sessionId, resultsEpoch),
    [uid, sessionId, resultsEpoch],
  )

  useEffect(() => {
    history.activate()
    return () => history.deactivate()
  }, [history])

  // Any member of a superset can be logged directly. Only the focused one displays a suggestion.
  const panelKey = panel && exerciseKey(panel)
  const panelHistory = useStore(history.data, (data) => panelKey ? data[panelKey] : undefined)
  return { panelHistory, historyFor: history.historyFor, loadProgression: history.load }
}
