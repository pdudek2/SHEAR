import { useEffect, useState } from 'react'
import { loadTemplateExerciseHistory } from '../lib/templateLaunchService'
import type { TemplateExerciseHistoryMap, WorkoutTemplate } from '../lib/templateService'

// The last best set per exercise of a plan day, read once for the list and its preview; null until it belongs to this day.
export function useDayHistory(uid: string | undefined, template: WorkoutTemplate | null, dayIndex: number): TemplateExerciseHistoryMap | null {
  const [loaded, setLoaded] = useState<{ uid: string; template: WorkoutTemplate; dayIndex: number; history: TemplateExerciseHistoryMap } | null>(null)
  useEffect(() => {
    if (!uid || !template) return
    let current = true
    void loadTemplateExerciseHistory(uid, template, dayIndex).then((history) => {
      if (current) setLoaded({ uid, template, dayIndex, history })
    })
    return () => { current = false }
  }, [uid, template, dayIndex])
  return loaded && loaded.uid === uid && loaded.template === template && loaded.dayIndex === dayIndex ? loaded.history : null
}
