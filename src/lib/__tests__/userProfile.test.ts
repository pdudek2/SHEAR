import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../firebase', () => ({ db: {} }))
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(() => ({})),
  getDoc: vi.fn(),
  runTransaction: vi.fn(),
  updateDoc: vi.fn(),
}))

import { getDoc, runTransaction, updateDoc } from 'firebase/firestore'
import { PROFILE_SAVE_TIMEOUT_MS, ProfileSaveNotConfirmedError, getProfile, saveProfile, updateProfile } from '../userProfile'

describe('profile saves', () => {
  afterEach(() => { vi.useRealTimers() })

  it('does not open onboarding from a cached absence', async () => {
    vi.mocked(getDoc).mockResolvedValueOnce({ exists: () => false, metadata: { fromCache: true } } as never)
    await expect(getProfile('user-1')).rejects.toThrow()
  })

  it('keeps the profile created by another device before onboarding submits', async () => {
    const saved = { displayName: 'Alex', weeklyGoal: 6, primaryGoal: 'strength', units: 'lbs', createdAt: 1 } as const
    let stored = saved
    vi.mocked(runTransaction).mockImplementationOnce((_, run) => run({
      get: async () => ({ exists: () => true, data: () => stored }),
      set: (_: unknown, value: typeof saved) => { stored = value },
    } as never))
    expect(await saveProfile('user-1', { ...saved, displayName: 'Other', units: 'kg' })).toEqual(saved)
    expect(stored).toEqual(saved)
  })

  it('stop waiting for a write the server never confirms, so the button does not spin for good', async () => {
    vi.useFakeTimers()
    vi.mocked(updateDoc).mockReturnValue(new Promise(() => undefined))
    vi.mocked(runTransaction).mockReturnValue(new Promise(() => undefined))

    const update = expect(updateProfile('user-1', { displayName: 'Alex' })).rejects.toBeInstanceOf(ProfileSaveNotConfirmedError)
    const save = expect(saveProfile('user-1', { displayName: 'Alex', weeklyGoal: 3, primaryGoal: 'strength', units: 'kg', createdAt: 1 })).rejects.toBeInstanceOf(ProfileSaveNotConfirmedError)
    await vi.advanceTimersByTimeAsync(PROFILE_SAVE_TIMEOUT_MS)
    await update
    await save

    vi.mocked(updateDoc).mockResolvedValue(undefined)
    await expect(updateProfile('user-1', { displayName: 'Alex' })).resolves.toBeUndefined()
  })
})
