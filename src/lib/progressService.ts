import { type DocumentData, type QueryDocumentSnapshot, type QuerySnapshot, collection, documentId, getDocs, limit, orderBy, query, startAfter, where } from 'firebase/firestore'
import { auth, db } from './firebase'

import { PROGRESS_SESSION_LIMIT, progressSessionWindow, sessionDetails, progressExtras, type ProgressRecordsResult, type ProgressSessionLite, type ProgressSessionsResult, type RecordSummary } from '../shared/progress'
import { confirmedQuery } from './confirmedQuery'
export * from '../shared/progress'

function toNum(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

const RECORD_LIMIT = 1_000
const PAGE_SIZE = 1_000

function normalizeProgressSession(uid: string, id: string, data: DocumentData): ProgressSessionLite {
  if (data.userId !== uid || !Number.isFinite(data.finishedAt)) throw new Error('Invalid exercise session.')
  const exerciseId = typeof data.exerciseId === 'string' ? data.exerciseId : ''
  const exerciseSource = (data.exerciseSource === 'user' ? 'user' : 'global') as 'user' | 'global'
  return {
    id,
    ...sessionDetails(data),
    ...progressExtras(data, exerciseId, exerciseSource),
    workoutId: typeof data.workoutId === 'string' ? data.workoutId : '',
    exerciseId,
    exerciseSource,
    finishedAt: data.finishedAt,
    totalVolume: toNum(data.totalVolume),
    totalSets: toNum(data.totalSets),
    bestSetWeight: toNum(data.bestSetWeight),
    exerciseName: typeof data.exerciseName === 'string' ? data.exerciseName : '',
    muscleGroups: Array.isArray(data.muscleGroups)
      ? data.muscleGroups.filter((g): g is string => typeof g === 'string')
      : [],
  }
}

function normalizeRecord(id: string, data: DocumentData): RecordSummary {
  return {
    id,
    exerciseId: typeof data.exerciseId === 'string' ? data.exerciseId : '',
    exerciseSource: (data.exerciseSource === 'user' ? 'user' : 'global') as 'user' | 'global',
    exerciseName: typeof data.exerciseName === 'string' ? data.exerciseName : '',
    maxWeight: toNum(data.maxWeight),
    maxReps: toNum(data.maxReps),
    bestVolume: toNum(data.bestVolume),
    totalSessions: toNum(data.totalSessions),
    lastPerformedAt: toNum(data.lastPerformedAt),
  }
}

function compareRecords(a: RecordSummary, b: RecordSummary): number {
  return b.maxWeight - a.maxWeight
    || b.bestVolume - a.bestVolume
    || b.maxReps - a.maxReps
    || a.exerciseName.localeCompare(b.exerciseName, 'en-US')
    || a.id.localeCompare(b.id)
}

// ── Queries ──────────────────────────────────────────────────────────────────

async function readSessionPage(uid: string, fromMs: number, after: ProgressSessionLite | null, count: number) {
  const snapshot = confirmedQuery(await getDocs(query(
    collection(db, 'exerciseSessions'),
    where('userId', '==', uid),
    where('finishedAt', '>=', fromMs),
    orderBy('finishedAt', 'desc'),
    ...(after ? [orderBy(documentId(), 'desc'), startAfter(after.finishedAt, after.id)] : []),
    limit(count),
  )))
  if (snapshot.metadata.fromCache) throw new Error('Only cached sessions were available.')
  return snapshot.docs
}

async function withPageDeadline<T>(request: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Progress read timed out.')), timeoutMs)
    })])
  } finally {
    clearTimeout(timer)
  }
}

export async function getProgressSessions(
  uid: string,
  fromMs: number,
  signal?: AbortSignal,
): Promise<ProgressSessionsResult> {
  function checkCurrent() {
    signal?.throwIfAborted()
    if (auth.currentUser?.uid !== uid) throw new Error('The user account has changed.')
  }

  checkCurrent()
  // Keep the latest sets available offline to Train and the exercise library.
  const first = await readSessionPage(uid, fromMs, null, PAGE_SIZE)
  checkCurrent()
  const sessions = first.map(doc => normalizeProgressSession(uid, doc.id, doc.data()))

  if (sessions.length === PAGE_SIZE) {
    // An open tab may outlive the deployed chunk. Only a failed import uses the original SDK.
    const readOlder = await withPageDeadline(import('./olderProgressSessions'), 15_000).then(
      module => module.readOlderProgressSessions,
      () => readSessionPage,
    )
    checkCurrent()
    while (sessions.length < PROGRESS_SESSION_LIMIT + 1) {
      const count = Math.min(PAGE_SIZE, PROGRESS_SESSION_LIMIT + 1 - sessions.length)
      // A page with 1,000 four-set entries can take over 20 seconds at 1 Mbit/s.
      const docs = await withPageDeadline(readOlder(uid, fromMs, sessions[sessions.length - 1], count), 30_000)
      checkCurrent()
      sessions.push(...docs.map(doc => normalizeProgressSession(uid, doc.id, doc.data())))
      if (docs.length < count) break
    }
  }

  return progressSessionWindow(sessions)
}

export async function getLatestProgressRecord(uid: string): Promise<ProgressRecordsResult> {
  const snap = confirmedQuery(await getDocs(query(
    collection(db, 'records'), where('userId', '==', uid), orderBy('lastPerformedAt', 'desc'), limit(1),
  )))
  if (snap.metadata?.fromCache) throw new Error('Only cached records were available.')
  return {
    records: snap.docs.map(document => normalizeRecord(document.id, document.data())),
    truncated: false,
  }
}

export async function getRecords(uid: string): Promise<ProgressRecordsResult> {
  const records: RecordSummary[] = []
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null

  while (records.length < RECORD_LIMIT + 1) {
    const remaining = RECORD_LIMIT + 1 - records.length
    const currentLimit = Math.min(PAGE_SIZE, remaining)
    let snap: QuerySnapshot<DocumentData>
    if (lastDoc) {
      snap = await getDocs(
        query(
          collection(db, 'records'),
          where('userId', '==', uid),
          startAfter(lastDoc),
          limit(currentLimit),
        ),
      )
    } else {
      snap = confirmedQuery(await getDocs(
        query(
          collection(db, 'records'),
          where('userId', '==', uid),
          limit(currentLimit),
        ),
      ))
    }

    if (snap.metadata?.fromCache) throw new Error('Only cached records were available.')
    records.push(...snap.docs.map((document) => normalizeRecord(document.id, document.data())))

    if (snap.docs.length < currentLimit) break

    lastDoc = snap.docs[snap.docs.length - 1] ?? null
    if (!lastDoc) break
  }

  return {
    records: records.slice(0, RECORD_LIMIT).sort(compareRecords),
    truncated: records.length > RECORD_LIMIT,
  }
}
