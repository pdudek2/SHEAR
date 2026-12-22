import { useEffect, useState } from 'react'
import { getRecentWorkouts, type WorkoutSummary } from '../lib/workoutService'
import type { WorkoutTemplate } from '../lib/templateService'
import { planListTarget } from '../shared/activePlan'
import { useProfileStore } from '../store/profileStore'

export function usePlanTarget(uid: string | undefined, templates: WorkoutTemplate[]) {
  const { profile, refreshActivePlan } = useProfileStore()
  const [history, setHistory] = useState<{ uid: string; rows: WorkoutSummary[] | null }>()
  useEffect(() => {
    if (!uid) return
    let cancelled = false
    void refreshActivePlan(uid)
    void getRecentWorkouts(uid, 50).then(rows => {
      if (!cancelled) setHistory({ uid, rows })
    }).catch(() => { if (!cancelled) setHistory({ uid, rows: null }) })
    return () => { cancelled = true }
  }, [uid, refreshActivePlan])
  const rows = history && history.uid === uid ? history.rows : undefined
  return planListTarget(templates, rows, profile?.activePlan ?? null)
}
