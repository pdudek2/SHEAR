import { create } from 'zustand'
import { getProfile, saveActivePlan, type UserProfile } from '../lib/userProfile'
import { newerActivePlan, type ActivePlan } from '../shared/activePlan'

export type ProfileStatus = 'loading' | 'ready' | 'missing' | 'error'

interface ProfileState {
  profileUid: string | null
  profile: UserProfile | null
  status: ProfileStatus
  loadProfile: (uid: string) => Promise<void>
  setProfile: (uid: string, profile: UserProfile) => void
  setActivePlan: (uid: string, activePlan: ActivePlan) => void
  resetProfile: () => void
}

let profileRequestVersion = 0

export const useProfileStore = create<ProfileState>((set, get) => ({
  profileUid: null,
  profile: null,
  status: 'loading',
  loadProfile: async (uid) => {
    const requestVersion = ++profileRequestVersion
    set({ profileUid: uid, profile: null, status: 'loading' })

    try {
      const profile = await getProfile(uid)
      if (requestVersion !== profileRequestVersion || get().profileUid !== uid) return
      set({ profile, status: profile ? 'ready' : 'missing' })
    } catch {
      if (requestVersion !== profileRequestVersion || get().profileUid !== uid) return
      set({ profile: null, status: 'error' })
    }
  },
  setProfile: (uid, profile) => {
    profileRequestVersion += 1
    set({ profileUid: uid, profile, status: 'ready' })
  },
  // Shown at once and saved behind it; a failed save keeps the choice on screen.
  setActivePlan: (uid, activePlan) => {
    const { profile, profileUid } = get()
    const current = profileUid === uid ? profile?.activePlan : undefined
    if (newerActivePlan(current, activePlan) !== activePlan) return
    if (profile && profileUid === uid) set({ profile: { ...profile, activePlan } })
    void saveActivePlan(uid, activePlan).catch((error: unknown) => console.error('[profileStore] active plan not saved', error))
  },
  resetProfile: () => {
    profileRequestVersion += 1
    set({ profileUid: null, profile: null, status: 'loading' })
  },
}))
