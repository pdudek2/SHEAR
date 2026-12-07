import { useEffect, useEffectEvent, useState } from 'react'
import { loadTemplateExerciseHistory } from '../lib/templateLaunchService'
import { templateExerciseKey, type TemplateExerciseHistoryMap, type WorkoutTemplate } from '../lib/templateService'

// What a day's history depends on; the same plan read again from the server has the same key.
const dayKey = (uid: string, template: WorkoutTemplate, dayIndex: number) => JSON.stringify([
  uid, template.id, dayIndex, template.days[dayIndex]?.exercises.map((exercise) => templateExerciseKey(exercise.exerciseId, exercise.exerciseSource)),
])

// The last best set per exercise of a plan day, read once for the list and its preview; null until it belongs to this day.
export function useDayHistory(uid: string | undefined, template: WorkoutTemplate | null, dayIndex: number): TemplateExerciseHistoryMap | null {
  const key = uid && template ? dayKey(uid, template, dayIndex) : null
  const [loaded, setLoaded] = useState<{ key: string; history: TemplateExerciseHistoryMap } | null>(null)
  const held = loaded?.key === key
  // A key implies a uid and a plan; an equal plan read again while a read is in flight does not restart it.
  const read = useEffectEvent(() => loadTemplateExerciseHistory(uid!, template!, dayIndex))
  useEffect(() => {
    if (!key || held) return
    let current = true
    void read().then((history) => {
      if (current) setLoaded({ key, history })
    })
    return () => { current = false }
  }, [key, held])
  return loaded && held ? loaded.history : null
}
