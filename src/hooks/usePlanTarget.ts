import { useEffect, useState } from 'react'
import { getRecentWorkouts, type WorkoutSummary } from '../lib/workoutService'
import type { WorkoutTemplate } from '../lib/templateService'
import { planListTarget } from '../shared/activePlan'
import { calcStreak } from '../shared/streak'
import { useDashboardStore } from '../store/dashboardStore'
import { useProfileStore } from '../store/profileStore'

export function usePlanTarget(uid: string | undefined, templates: WorkoutTemplate[], attempt = 0) {
  const { profile, refreshActivePlan } = useProfileStore()
  const cachedWorkouts = useDashboardStore((state) => (uid && state.uid === uid && state.ready ? state.workouts : undefined))
  const [history, setHistory] = useState<{ uid: string; rows: WorkoutSummary[] | null }>()
  useEffect(() => {
    if (!uid) return
    let cancelled = false
    const epoch = useDashboardStore.getState().resultsEpoch
    void refreshActivePlan(uid)
    void getRecentWorkouts(uid, 50).then(rows => {
      if (cancelled) return
      setHistory({ uid, rows })
      const store = useDashboardStore.getState()
      if (store.resultsEpoch === epoch && (!store.ready || store.uid !== uid)) {
        store.setSnapshot(uid, { workouts: rows, streak: calcStreak(rows) })
      }
    }).catch(() => { if (!cancelled) setHistory({ uid, rows: null }) })
    return () => { cancelled = true }
  }, [uid, refreshActivePlan, attempt])
  const rows = history && history.uid === uid ? history.rows : cachedWorkouts
  return { target: planListTarget(templates, rows, profile?.activePlan ?? null), history: rows }
}
