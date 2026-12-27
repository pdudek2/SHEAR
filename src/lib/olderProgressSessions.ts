import {
  collection, connectFirestoreEmulator, documentId, getDocs, getFirestore, limit, orderBy, query, startAfter, where,
} from 'firebase/firestore/lite'
import type { ProgressSessionLite } from '../shared/progress'
import { db } from './firebase'

const archive = getFirestore(db.app)
const emulatorState = globalThis as typeof globalThis & {
  __ironlogProgressEmulator?: typeof archive
}

if (import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true' && emulatorState.__ironlogProgressEmulator !== archive) {
  connectFirestoreEmulator(archive, '127.0.0.1', 8080)
  emulatorState.__ironlogProgressEmulator = archive
}

export async function readOlderProgressSessions(
  uid: string,
  fromMs: number,
  after: Pick<ProgressSessionLite, 'finishedAt' | 'id'>,
  count: number,
) {
  const snapshot = await getDocs(query(
    collection(archive, 'exerciseSessions'),
    where('userId', '==', uid),
    where('finishedAt', '>=', fromMs),
    orderBy('finishedAt', 'desc'),
    orderBy(documentId(), 'desc'),
    startAfter(after.finishedAt, after.id),
    limit(count),
  ))
  return snapshot.docs
}
