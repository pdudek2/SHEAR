import { deleteField, doc, getDoc, runTransaction, updateDoc } from 'firebase/firestore'
import { db } from './firebase'
import type { ActivePlan } from '../shared/activePlan'

export type PrimaryGoal = 'strength' | 'hypertrophy' | 'endurance' | 'weight_loss'
export type Units = 'kg' | 'lbs'

export interface UserProfile {
  displayName: string
  weeklyGoal: number
  primaryGoal: PrimaryGoal
  units: Units
  createdAt: number
  activePlan?: ActivePlan
}

export async function getProfile(uid: string): Promise<UserProfile | null> {
  const snap = await getDoc(doc(db, 'users', uid))
  if (snap.exists()) return snap.data() as UserProfile
  if (snap.metadata.fromCache) throw new Error('Profile absence not confirmed by server')
  return null
}

// A timed-out transaction can still finish. Re-reading inside it makes another submission safe.
export const PROFILE_SAVE_TIMEOUT_MS = 15_000

export class ProfileSaveNotConfirmedError extends Error {
  constructor() {
    super('Profile save not confirmed yet.')
    this.name = 'ProfileSaveNotConfirmedError'
  }
}

async function bounded<T>(write: Promise<T>): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([write, new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new ProfileSaveNotConfirmedError()), PROFILE_SAVE_TIMEOUT_MS)
    })])
  } finally {
    clearTimeout(timeout)
  }
}

export function saveProfile(uid: string, profile: UserProfile): Promise<UserProfile> {
  const ref = doc(db, 'users', uid)
  return bounded(runTransaction(db, async transaction => {
    const current = await transaction.get(ref)
    if (current.exists()) return current.data() as UserProfile
    transaction.set(ref, profile)
    return profile
  }))
}

// A preference, not session data: queued while offline and not awaited by the screen.
export function saveActivePlan(uid: string, activePlan: ActivePlan | null): Promise<void> {
  return updateDoc(doc(db, 'users', uid), { activePlan: activePlan ?? deleteField() })
}

export async function updateProfile(
  uid: string,
  data: Partial<Omit<UserProfile, 'createdAt'>>
): Promise<void> {
  await bounded(updateDoc(doc(db, 'users', uid), data))
}
