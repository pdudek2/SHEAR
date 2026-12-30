import { partialSessionSets, workoutSetCount } from './workoutLimits'

type Session = {
  label?: string | null
  exercises: readonly { name: string; sets: readonly { done: boolean }[] }[]
}

export const setCount = (n: number) => `${n} ${n === 1 ? 'set' : 'sets'}`

export function finishReview(session: Session) {
  const name = session.label?.trim()
  let total = 0
  let logged = 0
  const rows = session.exercises.flatMap((exercise, index) => {
    const count = exercise.sets.filter(set => set.done).length
    total += exercise.sets.length
    logged += count
    return count ? [{ index, name: exercise.name, count }] : []
  })
  return {
    rows, logged, total,
    title: logged ? `Finish ${name || 'workout'}?` : 'No sets logged',
    detail: logged ? `${logged} of ${setCount(total)} logged` : name || 'Workout',
    save: `Save ${setCount(logged)} and finish`,
    discard: `${name || 'Workout'} · ${logged ? setCount(logged) + ' will be lost.' : 'No sets logged'}`,
  }
}

type FinishSource = {
  sessionId: string
  label?: string | null
  startedAt: number
  exercises: readonly {
    exerciseId: string
    exerciseSource: 'global' | 'user'
    name: string
    sets: readonly { weight: string; reps: string; done: boolean }[]
  }[]
}

export function finishSnapshot(session: FinishSource, at: number) {
  const exercises = session.exercises.flatMap(({ exerciseId, exerciseSource, name, sets }) => {
    const logged = sets.filter(set => set.done).map(set => ({ weight: Number(set.weight), reps: Number(set.reps) }))
    return logged.length ? [{ exerciseId, exerciseSource, name, sets: logged }] : []
  })
  if (!exercises.length) return null
  return {
    id: session.sessionId, label: session.label?.trim() || null, startedAt: session.startedAt, finishedAt: at,
    exercises, ...partialSessionSets(workoutSetCount(session.exercises), exercises),
  }
}

export type FinishSnapshot = NonNullable<ReturnType<typeof finishSnapshot>>
