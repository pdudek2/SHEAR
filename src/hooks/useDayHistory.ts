import { useEffect, useEffectEvent, useState } from 'react'
import { loadTemplateExerciseHistory } from '../lib/templateLaunchService'
import { templateExerciseKey, type TemplateExerciseHistoryMap, type WorkoutTemplate } from '../lib/templateService'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'

// What a day's history depends on; the same plan read again from the server has the same key.
const dayKey = (uid: string, template: WorkoutTemplate, dayIndex: number) => JSON.stringify([
  uid, template.id, dayIndex, template.days[dayIndex]?.exercises.map((exercise) => templateExerciseKey(exercise.exerciseId, exercise.exerciseSource)),
])

// The last best set per exercise of a plan day, kept warm across returns while refreshing in the background; null until it belongs to this day.
export function useDayHistory(uid: string | undefined, template: WorkoutTemplate | null, dayIndex: number): TemplateExerciseHistoryMap | null {
  const key = uid && template ? dayKey(uid, template, dayIndex) : null
  const resultsEpoch = useDashboardStore((state) => state.resultsEpoch)
  const cached = useDashboardStore((state) => (
    uid && key && state.dayHistory?.uid === uid ? state.dayHistory.entries[key] ?? null : null
  ))
  const [loaded, setLoaded] = useState<{ key: string; epoch: number; history: TemplateExerciseHistoryMap | null } | null>(null)
  const fresh = loaded?.key === key && loaded.epoch === resultsEpoch
  // A key implies a uid and a plan; an equal plan read again while a read is in flight does not restart it.
  const read = useEffectEvent(() => loadTemplateExerciseHistory(uid!, template!, dayIndex))
  useEffect(() => {
    if (!key || !uid || fresh) return
    let current = true
    const epoch = resultsEpoch
    void read()
      .then((history) => {
        if (!current) return
        if (useAuthStore.getState().user?.uid !== uid || useDashboardStore.getState().resultsEpoch !== epoch) return
        setLoaded({ key, epoch, history })
        useDashboardStore.getState().setDayHistory(uid, key, history, epoch)
      })
      .catch((error: unknown) => {
        if (!current) return
        console.error('[useDayHistory] load failed', error)
        useDashboardStore.getState().clearDayHistoryKey(uid, key)
        setLoaded({ key, epoch, history: null })
      })
    return () => { current = false }
  }, [key, uid, resultsEpoch, fresh])
  if (loaded && fresh) return loaded.history
  return cached
}
