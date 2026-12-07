import { create } from 'zustand'
import { getProfile, saveActivePlan, type UserProfile } from '../lib/userProfile'
import { createdActivePlan, newerActivePlan, rejectedByRules, sameActivePlan, type ActivePlan } from '../shared/activePlan'

export type ProfileStatus = 'loading' | 'ready' | 'missing' | 'error'

interface ProfileState {
  profileUid: string | null
  profile: UserProfile | null
  status: ProfileStatus
  loadProfile: (uid: string) => Promise<void>
  setProfile: (uid: string, profile: UserProfile) => void
  setActivePlan: (uid: string, activePlan: ActivePlan | null) => void
  activateCreatedPlan: (uid: string, templateId: string) => void
  refreshActivePlan: (uid: string) => Promise<void>
  // Bumped when an active plan arrives that plans loaded earlier may not contain yet.
  activePlanEpoch: number
  resetProfile: () => void
}

let profileRequestVersion = 0

export const useProfileStore = create<ProfileState>((set, get) => ({
  profileUid: null,
  profile: null,
  status: 'loading',
  activePlanEpoch: 0,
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
  // Shown at once and saved behind it. A failed save keeps the choice on screen unless the rules refused it.
  setActivePlan: (uid, activePlan) => {
    const { profile, profileUid } = get()
    const current = profileUid === uid ? profile?.activePlan : undefined
    if (activePlan && newerActivePlan(current, activePlan) !== activePlan) return
    if (profile && profileUid === uid) set({ profile: withActivePlan(profile, activePlan) })
    void saveActivePlan(uid, activePlan).catch(async (error: unknown) => {
      console.error('[profileStore] active plan not saved', error)
      if (!rejectedByRules(error)) return
      const stored = await getProfile(uid).catch(() => null)
      if (stored) mergeStoredActivePlan(uid, stored.activePlan ?? null)
    })
  },
  activateCreatedPlan: (uid, templateId) => {
    const { profile, profileUid } = get()
    get().setActivePlan(uid, createdActivePlan(templateId, Date.now(), profileUid === uid ? profile?.activePlan : null))
    set((state) => ({ activePlanEpoch: state.activePlanEpoch + 1 }))
  },
  // Keeps the loaded profile; only a newer stored choice replaces the one on screen. A failed read changes nothing.
  refreshActivePlan: async (uid) => {
    const version = profileRequestVersion
    let stored: UserProfile | null = null
    try { stored = await getProfile(uid) } catch { return }
    if (stored && version === profileRequestVersion) mergeStoredActivePlan(uid, stored.activePlan ?? null)
  },
  resetProfile: () => {
    profileRequestVersion += 1
    set({ profileUid: null, profile: null, status: 'loading' })
  },
}))

function mergeStoredActivePlan(uid: string, stored: ActivePlan | null) {
  const { profile, profileUid } = useProfileStore.getState()
  if (!profile || profileUid !== uid) return
  const merged = newerActivePlan(profile.activePlan, stored)
  if (sameActivePlan(merged, profile.activePlan ?? null)) return
  useProfileStore.setState((state) => ({ profile: withActivePlan(profile, merged), activePlanEpoch: state.activePlanEpoch + 1 }))
}

function withActivePlan(profile: UserProfile, activePlan: ActivePlan | null): UserProfile {
  const next = { ...profile, activePlan: activePlan ?? undefined }
  if (!activePlan) delete next.activePlan
  return next
}
