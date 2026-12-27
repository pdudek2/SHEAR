import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore'
import { db } from './firebase'
import { confirmedQuery } from './confirmedQuery'
import { countsTowardVolume, sessionBestSet } from '../shared/progress'

export interface ExerciseSession {
  id: string
  workoutId: string
  exerciseName?: string
  startedAt: number
  finishedAt?: number
  label: string | null
  totalSets: number
  totalReps: number
  totalVolume: number
  bestSetWeight: number
  bestSetReps: number
  sets: { weight: number; reps: number }[]
}

export interface ExerciseRecord {
  exerciseId: string
  exerciseName: string
  maxWeight: number
  maxReps: number
  totalSessions: number
  bestVolume: number
  lastPerformedAt: number
}

function toNum(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

function asRecord(v: unknown): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  return v as Record<string, unknown>
}

export async function getExerciseSessions(
  uid: string,
  exerciseId: string,
  source: 'global' | 'user',
  count = 10,
): Promise<ExerciseSession[]> {
  return (await readExerciseSessions(uid, exerciseId, source, count)).data
}

export async function readExerciseSessions(
  uid: string,
  exerciseId: string,
  source: 'global' | 'user',
  count: number,
) {
  const q = query(
    collection(db, 'exerciseSessions'),
    where('userId', '==', uid),
    where('exerciseId', '==', exerciseId),
    where('exerciseSource', '==', source),
    orderBy('startedAt', 'desc'),
    limit(count),
  )
  const snap = confirmedQuery(await getDocs(q))
  const sessions = snap.docs.map((docSnap) => {
    const d = asRecord(docSnap.data())
    return {
      id: docSnap.id,
      workoutId: typeof d.workoutId === 'string' ? d.workoutId : '',
      exerciseName: typeof d.exerciseName === 'string' ? d.exerciseName.trim() : undefined,
      startedAt: toNum(d.startedAt),
      finishedAt: toNum(d.finishedAt) || toNum(d.startedAt),
      label: typeof d.label === 'string' && d.label.trim() ? d.label : null,
      totalSets: toNum(d.totalSets),
      totalReps: toNum(d.totalReps),
      totalVolume: countsTowardVolume(exerciseId, source) ? toNum(d.totalVolume) : 0,
      ...sessionBestSet(d, exerciseId, source, toNum(d.bestSetWeight)),
      sets: Array.isArray(d.sets)
        ? d.sets.map((s) => {
            const r = asRecord(s)
            return { weight: toNum(r.weight), reps: toNum(r.reps) }
          })
        : [],
    }
  })
  return { data: sessions, fromCache: snap.metadata.fromCache }
}

export async function readExerciseRecord(
  uid: string,
  exerciseId: string,
  source: 'global' | 'user',
) {
  const q = query(
    collection(db, 'records'),
    where('userId', '==', uid),
    where('exerciseId', '==', exerciseId),
    where('exerciseSource', '==', source),
    limit(1),
  )
  const snap = confirmedQuery(await getDocs(q))
  if (snap.empty) return { data: null, fromCache: false }
  const d = asRecord(snap.docs[0].data())
  const record: ExerciseRecord = {
    exerciseId: typeof d.exerciseId === 'string' ? d.exerciseId : exerciseId,
    exerciseName: typeof d.exerciseName === 'string' ? d.exerciseName : '',
    maxWeight: toNum(d.maxWeight),
    maxReps: toNum(d.maxReps),
    totalSessions: toNum(d.totalSessions),
    bestVolume: toNum(d.bestVolume),
    lastPerformedAt: toNum(d.lastPerformedAt),
  }
  return { data: record, fromCache: snap.metadata.fromCache }
}
