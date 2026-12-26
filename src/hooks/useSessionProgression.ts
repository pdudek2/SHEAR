import { useMemo } from 'react'
import { createStore, useStore } from 'zustand'
import { readProgressionSessions } from '../lib/overloadService'
import { exerciseKey } from '../shared/compression'
import type { ProgressionSession } from '../shared/progression'
import type { WorkoutExercise } from '../store/workoutStore'

export function useSessionProgression(uid: string | undefined, sessionId: string | undefined, panel: WorkoutExercise | null) {
  const history = useMemo(() => {
    const data = createStore<Partial<Record<string, ProgressionSession[]>>>(() => ({}))
    const requested = new Set<string>()
    function load(exercise: WorkoutExercise) {
      const key = exerciseKey(exercise)
      if (!uid || !sessionId || requested.has(key)) return
      requested.add(key)
      readProgressionSessions(uid, exercise.exerciseId, exercise.exerciseSource).then(
        (sessions) => data.setState({ [key]: sessions }),
        (error) => {
          console.error('[overloadService] query failed', error)
          requested.delete(key)
        },
      )
    }
    return { data, load, historyFor: (exercise: WorkoutExercise) => data.getState()[exerciseKey(exercise)] }
  }, [uid, sessionId])

  // Any member of a superset can be logged directly. Only the focused one displays a suggestion.
  const panelKey = panel && exerciseKey(panel)
  const panelHistory = useStore(history.data, (data) => panelKey ? data[panelKey] : undefined)
  return { panelHistory, historyFor: history.historyFor, loadProgression: history.load }
}
