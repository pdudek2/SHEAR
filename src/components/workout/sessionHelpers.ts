import { useEffect, useState, type MouseEvent, type PointerEvent } from 'react'
export { planPositions, setReference } from '../../shared/workoutDisplay'
import type { WorkoutExercise } from '../../store/workoutStore'
import { getExerciseSessions, type ExerciseSession } from '../../lib/exerciseDetailService'

export const MEMBER_LETTERS = 'ABCDEF'

type ExerciseRef = Pick<WorkoutExercise, 'exerciseId' | 'exerciseSource'>

// A tap on a field that already has focus fires no focus event (Android Chrome keeps focus after Back hides the
// keyboard), so the caret would land inside the number; selecting it again makes typing replace it.
let retapped: EventTarget | null = null
export const selectOnRetap = {
  onPointerDown: (event: PointerEvent<HTMLInputElement>) => { retapped = document.activeElement === event.currentTarget ? event.currentTarget : null },
  // Releasing the mouse on selected text puts the caret there (WebKit already on the first tap) unless prevented.
  onMouseUp: (event: MouseEvent<HTMLInputElement>) => { event.preventDefault() },
  onClick: (event: MouseEvent<HTMLInputElement>) => { if (retapped === event.currentTarget) event.currentTarget.select(); retapped = null },
}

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
