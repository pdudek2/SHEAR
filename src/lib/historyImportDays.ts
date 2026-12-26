import { collection, getDocsFromServer, limit, orderBy, query, where } from 'firebase/firestore'
import { localDay, startedAtOf, type ImportWorkout } from '../shared/historyCsv'
import { auth, db } from './firebase'

export async function getExistingWorkoutDays(uid: string, workouts: Pick<ImportWorkout, 'date' | 'time'>[]) {
  const days = [...new Set(workouts.map(workout => localDay(startedAtOf(workout))))].sort()
  const existing = new Set<string>()
  if (!days.length) return existing
  const pageSize = Math.min(days.length, 250)
  const start = new Date(days[0] + 'T00:00').getTime()
  if (auth.currentUser?.uid !== uid) throw new Error('No active user session.')

  while (days.length) {
    const end = new Date(days.at(-1) + 'T00:00')
    end.setHours(24, 0, 0, 0)
    const page = await getDocsFromServer(query(
      collection(db, 'workouts'),
      where('userId', '==', uid),
      where('startedAt', '>=', start),
      where('startedAt', '<', end.getTime()),
      orderBy('startedAt', 'desc'),
      limit(pageSize),
    ))
    if (auth.currentUser?.uid !== uid) throw new Error('The user account has changed.')
    const dates = page.docs.map(doc => localDay(doc.get('startedAt')))
    const oldest = dates.at(-1)
    if (!oldest) break

    // A single workout settles a whole day, even if a page ends in the middle of it.
    const seen = new Set(dates)
    while (days.length && days.at(-1)! >= oldest) {
      const day = days.pop()!
      if (seen.has(day)) existing.add(day)
    }
    if (dates.length < pageSize) break
  }
  return existing
}
