import { useEffect, useState } from 'react'
import type { WorkoutExercise } from '../store/workoutStore'
import { getExerciseSessions, type ExerciseSession } from '../lib/exerciseDetailService'

type ExerciseRef = Pick<WorkoutExercise, 'exerciseId' | 'exerciseSource'>
type Previous = ExerciseSession | null | undefined

export function usePreviousSessions(userId: string | undefined, exercises: ExerciseRef[]) {
  const refsKey = exercises.map((exercise) => `${exercise.exerciseSource}:${exercise.exerciseId}`).join('|')
  const key = `${userId}:${refsKey}`
  const [loaded, setLoaded] = useState<{ key: string; sessions: Previous[] } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!userId || !refsKey) return
    let current = true
    const refs = refsKey.split('|').map((entry) => {
      const at = entry.indexOf(':')
      return { exerciseSource: entry.slice(0, at) as ExerciseRef['exerciseSource'], exerciseId: entry.slice(at + 1) }
    })
    void Promise.all(refs.map((ref) => getExerciseSessions(userId, ref.exerciseId, ref.exerciseSource, 1)
      .then(([session]) => session ?? null, () => undefined)))
      .then((sessions) => { if (current) setLoaded({ key, sessions }) })
    return () => { current = false }
  }, [key, refsKey, userId, attempt])

  const sessions = loaded?.key === key ? loaded.sessions : null
  const retry = sessions?.includes(undefined) ? () => setAttempt(n => n + 1) : null
  return { sessions, retry }
}
