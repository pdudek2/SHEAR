import { useEffect, useState } from 'react'
import type { WorkoutExercise } from '../store/workoutStore'
import { getExerciseSessions, type ExerciseSession } from '../lib/exerciseDetailService'
import { registerUserCacheReset } from '../lib/userCacheReset'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'

type ExerciseRef = Pick<WorkoutExercise, 'exerciseId' | 'exerciseSource'>
type Previous = ExerciseSession | null | undefined

// Keeps the last confirmed "Last" cell per exercise within one active session while always refreshing in the background.
let sessionSeed: { uid: string; sessionId: string; epoch: number; entries: Map<string, ExerciseSession | null> } | null = null

const refKey = (ref: ExerciseRef) => `${ref.exerciseSource}:${ref.exerciseId}`

export function clearPreviousSessionsCache(): void {
  sessionSeed = null
}
registerUserCacheReset(clearPreviousSessionsCache)

// A plan start has just read these rows, so its session can open with them.
export function seedPreviousSessions(uid: string, sessionId: string, epoch: number, entries: Map<string, ExerciseSession | null>): void {
  sessionSeed = { uid, sessionId, epoch, entries: new Map(entries) }
}

function readSeed(
  userId: string | undefined,
  sessionId: string | undefined,
  epoch: number,
  keys: string[],
): Previous[] | null {
  if (!userId || !sessionId || !keys.length) return null
  if (!sessionSeed || sessionSeed.uid !== userId || sessionSeed.sessionId !== sessionId || sessionSeed.epoch !== epoch) {
    return null
  }
  const results: Previous[] = []
  for (const entryKey of keys) {
    if (!sessionSeed.entries.has(entryKey)) return null
    results.push(sessionSeed.entries.get(entryKey) ?? null)
  }
  return results
}

export function previousSessionForLog(userId: string | undefined, sessionId: string, exercise: ExerciseRef) {
  return readSeed(userId, sessionId, useDashboardStore.getState().resultsEpoch, [refKey(exercise)])?.[0]
}

export function usePreviousSessions(
  userId: string | undefined,
  exercises: ExerciseRef[],
  sessionId?: string,
) {
  const resultsEpoch = useDashboardStore((state) => state.resultsEpoch)
  const keys = exercises.map(refKey)
  const refsKey = keys.join('|')
  const key = `${userId}:${sessionId ?? ''}:${resultsEpoch}:${refsKey}`
  const seeded = readSeed(userId, sessionId, resultsEpoch, keys)
  const [loaded, setLoaded] = useState<{ key: string; sessions: Previous[] } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!userId || !refsKey) return
    let current = true
    const epoch = resultsEpoch
    const refs = refsKey.split('|').map((entry) => {
      const at = entry.indexOf(':')
      return {
        entryKey: entry,
        exerciseSource: entry.slice(0, at) as ExerciseRef['exerciseSource'],
        exerciseId: entry.slice(at + 1),
      }
    })
    void Promise.all(refs.map((ref) => getExerciseSessions(userId, ref.exerciseId, ref.exerciseSource, 1)
      .then(([session]) => {
        if (!current) return undefined
        const confirmed = session ?? null
        if (sessionId && useAuthStore.getState().user?.uid === userId && useDashboardStore.getState().resultsEpoch === epoch) {
          if (!sessionSeed || sessionSeed.uid !== userId || sessionSeed.sessionId !== sessionId || sessionSeed.epoch !== epoch) {
            sessionSeed = { uid: userId, sessionId, epoch, entries: new Map() }
          }
          sessionSeed.entries.set(ref.entryKey, confirmed)
        }
        return confirmed
      }, () => {
        if (
          current
          && sessionId
          && useAuthStore.getState().user?.uid === userId
          && useDashboardStore.getState().resultsEpoch === epoch
          && sessionSeed?.uid === userId
          && sessionSeed.sessionId === sessionId
          && sessionSeed.epoch === epoch
        ) {
          sessionSeed.entries.delete(ref.entryKey)
        }
        return undefined
      })))
      .then((sessions) => { if (current) setLoaded({ key, sessions }) })
    return () => { current = false }
  }, [key, refsKey, userId, sessionId, resultsEpoch, attempt])

  const sessions = loaded?.key === key ? loaded.sessions : seeded
  const retry = sessions?.includes(undefined) ? () => setAttempt(n => n + 1) : null
  return { sessions, retry }
}
