import { useEffect, useState } from 'react'
import { getRecentWorkouts, type WorkoutSummary } from '../lib/workoutService'
import type { WorkoutTemplate } from '../lib/templateService'
import { activePlanDay } from '../shared/activePlan'
import { useProfileStore } from '../store/profileStore'

export function usePlanTarget(uid: string | undefined, templates: WorkoutTemplate[]) {
  const { profile, refreshActivePlan } = useProfileStore()
  const [history, setHistory] = useState<{ uid: string; rows: WorkoutSummary[] }>()
  useEffect(() => {
    if (!uid) return
    let cancelled = false
    void refreshActivePlan(uid)
    void getRecentWorkouts(uid, 50).then(rows => {
      if (!cancelled) setHistory({ uid, rows })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [uid, refreshActivePlan])
  const rows = history && history.uid === uid ? history.rows : []
  return activePlanDay(templates, rows, profile?.activePlan ?? null, profile?.createdAt ?? 0).target
}
