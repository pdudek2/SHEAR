import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserProfile } from '../lib/userProfile'
import { useProfileStore } from './profileStore'

const mocks = vi.hoisted(() => ({ getProfile: vi.fn(), saveActivePlan: vi.fn() }))

vi.mock('../lib/userProfile', () => ({ getProfile: mocks.getProfile, saveActivePlan: mocks.saveActivePlan }))

const lbsProfile: UserProfile = {
  displayName: 'Patryk',
  weeklyGoal: 3,
  primaryGoal: 'strength',
  units: 'lbs',
  createdAt: 1,
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((nextResolve) => { resolve = nextResolve })
  return { promise, resolve }
}

describe('profileStore readiness', () => {
  beforeEach(() => {
    mocks.getProfile.mockReset()
    useProfileStore.setState({
      profileUid: null,
      profile: null,
      status: 'loading',
    })
  })

  it('loads the authenticated account profile with its preferred units', async () => {
    mocks.getProfile.mockResolvedValue(lbsProfile)

    await useProfileStore.getState().loadProfile('user-1')

    expect(useProfileStore.getState()).toMatchObject({
      profileUid: 'user-1',
      profile: lbsProfile,
      status: 'ready',
    })
  })

  it('keeps a failed profile read distinct from a missing profile', async () => {
    mocks.getProfile.mockRejectedValue(new Error('offline'))

    await useProfileStore.getState().loadProfile('user-1')

    expect(useProfileStore.getState()).toMatchObject({
      profileUid: 'user-1',
      profile: null,
      status: 'error',
    })
  })

  it('ignores a stale response after the authenticated account changes', async () => {
    const oldRequest = deferred<UserProfile | null>()
    mocks.getProfile
      .mockReturnValueOnce(oldRequest.promise)
      .mockResolvedValueOnce({ ...lbsProfile, displayName: 'New account' })

    const firstLoad = useProfileStore.getState().loadProfile('user-1')
    await useProfileStore.getState().loadProfile('user-2')
    oldRequest.resolve(lbsProfile)
    await firstLoad

    expect(useProfileStore.getState()).toMatchObject({
      profileUid: 'user-2',
      profile: { displayName: 'New account' },
      status: 'ready',
    })
  })
})

describe('profileStore active plan', () => {
  const choice = { templateId: 'plan-a', dayId: 'pull', setAt: 10 }

  beforeEach(() => {
    mocks.getProfile.mockReset()
    mocks.saveActivePlan.mockReset()
    useProfileStore.getState().setProfile('user-1', lbsProfile)
  })

  it('keeps a choice on screen when its save only failed to reach the server', async () => {
    mocks.saveActivePlan.mockRejectedValue(Object.assign(new Error('offline'), { code: 'unavailable' }))
    useProfileStore.getState().setActivePlan('user-1', choice)
    await vi.waitFor(() => expect(mocks.saveActivePlan).toHaveBeenCalled())
    await Promise.resolve()
    expect(mocks.getProfile).not.toHaveBeenCalled()
    expect(useProfileStore.getState().profile?.activePlan).toEqual(choice)
  })

  it('shows the stored choice when the rules refuse ours as older', async () => {
    const newer = { templateId: 'plan-b', dayId: null, setAt: 20 }
    mocks.saveActivePlan.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }))
    mocks.getProfile.mockResolvedValue({ ...lbsProfile, activePlan: newer })
    useProfileStore.getState().setActivePlan('user-1', choice)
    expect(useProfileStore.getState().profile?.activePlan).toEqual(choice)
    await vi.waitFor(() => expect(useProfileStore.getState().profile?.activePlan).toEqual(newer))
  })

  it('keeps a newer choice made while a refused save re-reads the profile', async () => {
    const stored = { templateId: 'plan-b', dayId: null, setAt: 20 }
    const later = { templateId: 'plan-c', dayId: 'legs', setAt: 30 }
    const read = deferred<UserProfile | null>()
    mocks.getProfile.mockReturnValue(read.promise)
    mocks.saveActivePlan
      .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }))
      .mockResolvedValue(undefined)
    useProfileStore.getState().setActivePlan('user-1', choice)
    await vi.waitFor(() => expect(mocks.getProfile).toHaveBeenCalled())
    useProfileStore.getState().setActivePlan('user-1', later)
    read.resolve({ ...lbsProfile, activePlan: stored })
    await read.promise
    await Promise.resolve()
    expect(useProfileStore.getState().profile?.activePlan).toEqual(later)
  })

  it('makes a new plan active over a stored choice stamped ahead by another device clock', () => {
    mocks.saveActivePlan.mockResolvedValue(undefined)
    const ahead = Date.now() + 3_600_000
    useProfileStore.getState().setProfile('user-1', { ...lbsProfile, activePlan: { templateId: 'plan-a', dayId: null, setAt: ahead } })
    useProfileStore.getState().activateCreatedPlan('user-1', 'plan-new')
    expect(useProfileStore.getState().profile?.activePlan).toEqual({ templateId: 'plan-new', dayId: null, setAt: ahead + 1 })
  })

  it('merges a re-read without blanking the profile: a newer stored choice wins, a newer local one stays, a failed read changes nothing', async () => {
    const before = useProfileStore.getState()
    mocks.getProfile.mockRejectedValueOnce(new Error('offline'))
    await useProfileStore.getState().refreshActivePlan('user-1')
    expect(useProfileStore.getState()).toMatchObject({ profile: lbsProfile, status: 'ready', activePlanEpoch: before.activePlanEpoch })

    const stored = { templateId: 'plan-b', dayId: 'push', setAt: 20 }
    mocks.getProfile.mockResolvedValueOnce({ ...lbsProfile, displayName: 'Elsewhere', activePlan: stored })
    await useProfileStore.getState().refreshActivePlan('user-1')
    expect(useProfileStore.getState().profile).toEqual({ ...lbsProfile, activePlan: stored })
    expect(useProfileStore.getState().activePlanEpoch).toBe(before.activePlanEpoch + 1)

    mocks.saveActivePlan.mockReturnValue(new Promise(() => undefined))
    const pending = { templateId: 'plan-c', dayId: null, setAt: 30 }
    useProfileStore.getState().setActivePlan('user-1', pending)
    mocks.getProfile.mockResolvedValueOnce({ ...lbsProfile, activePlan: stored })
    await useProfileStore.getState().refreshActivePlan('user-1')
    expect(useProfileStore.getState().profile?.activePlan).toEqual(pending)
    expect(useProfileStore.getState().activePlanEpoch).toBe(before.activePlanEpoch + 1)
  })
})

