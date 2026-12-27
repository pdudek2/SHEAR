import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ActiveWorkout } from '../../store/workoutStore'

type SnapshotListener = (snapshot: {
  session: ActiveWorkout | null
  sessionRevision?: string | null
  fromCache: boolean
  hasPendingWrites: boolean
}) => void

const listener = vi.hoisted(() => ({ current: null as SnapshotListener | null }))
const ActiveSessionConflictError = vi.hoisted(() => class ActiveSessionConflictError extends Error {
  constructor() {
    super('The active session changed on the server.')
    this.name = 'ActiveSessionConflictError'
  }
})
const claimActiveSession = vi.hoisted(() => vi.fn<typeof import('../../lib/activeSessionService').claimActiveSession>())
const loadActiveSessionFromServer = vi.hoisted(() => vi.fn<() => Promise<{
  session: ActiveWorkout | null
  sessionRevision: string | null
}>>())
const saveActiveSession = vi.hoisted(() => vi.fn().mockResolvedValue({ sessionRevision: 'revision-saved' }))
const discardStaleSessionLifecycle = vi.hoisted(() => vi.fn())

vi.mock('../../lib/activeSessionService', () => ({
  ActiveSessionConflictError,
  attemptedRevisionOf: (error: unknown) => (error instanceof Error && error.message === 'offline' ? 'revision-lost-answer' : null),
  claimActiveSession,
  loadActiveSessionFromServer,
  saveActiveSession,
  subscribeToActiveSession: vi.fn((_uid: string, onChange: SnapshotListener) => {
    listener.current = onChange
    return vi.fn()
  }),
}))

vi.mock('../../lib/workoutClosureService', () => ({
  WorkoutClosureError: class WorkoutClosureError extends Error {},
}))

vi.mock('../../lib/workoutLifecycle', () => ({
  discardStaleSessionLifecycle,
}))

import { MAX_ACTIVE_SESSION_AGE_MS } from '../../lib/sessionDuration'
import { useActiveSession } from '../../hooks/useActiveSession'
import { usePassiveActiveSessionSync } from '../../hooks/usePassiveActiveSessionSync'
import {
  clearWorkoutClosureIntent,
  readWorkoutClosureIntent,
  writeWorkoutClosureIntent,
  type WorkoutClosureIntent,
} from '../../lib/workoutClosureIntent'
import { WorkoutClosureError } from '../../lib/workoutClosureService'
import { useWorkoutStore } from '../../store/workoutStore'
import { useAuthStore } from '../../store/authStore'
import { readActiveSessionBackupRecord, writeActiveSessionBackup } from '../../lib/activeSessionBackup'
import type { User } from 'firebase/auth'

const remoteSession: ActiveWorkout = {
  sessionId: 'server-session',
  startedAt: Date.now(),
  exercises: [],
}

const staleRemoteSession: ActiveWorkout = {
  ...remoteSession,
  sessionId: 'stale-server-session',
  startedAt: Date.now() - (13 * 60 * 60 * 1000),
}

const editableRemoteSession: ActiveWorkout = {
  ...remoteSession,
  exercises: [{
    exerciseId: 'bench-press',
    exerciseSource: 'global',
    name: 'Bench Press',
    sets: [{ weight: '80', reps: '5', done: false }],
  }],
}

const initialSnapshot = {
  session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
}

const rejectedClosure = Object.assign(new Error('Invalid request'), { kind: 'definitive' as const, status: 400 })

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

function openEditableSession() {
  const hook = renderHook(() => useActiveSession('user-1'))
  act(() => listener.current?.(initialSnapshot))
  return hook
}

async function changeVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
}

function logSet() {
  act(() => useWorkoutStore.getState().toggleSetDone(0, 0))
  return useWorkoutStore.getState().active!
}

function warnsBeforeUnload() {
  return !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
}

function refuseBackupWrites() {
  const setItem = window.localStorage.setItem
  return vi.spyOn(window.localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === 'ironlog-active-session-backup:user-1') throw new DOMException('Full', 'QuotaExceededError')
    setItem(key, value)
  })
}

async function leaveWithUnsavedSet() {
  const { unmount } = openEditableSession()
  const full = refuseBackupWrites()
  saveActiveSession.mockRejectedValueOnce(new Error('offline'))
  const logged = logSet()
  await act(async () => unmount())
  return { full, logged }
}

describe('useActiveSession snapshot authority', () => {
  beforeEach(() => {
    const values = new Map<string, string>()
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    })
    useAuthStore.getState().setUser({ uid: 'user-1' } as User)
    useWorkoutStore.getState().clearWorkout()
    listener.current = null
    claimActiveSession.mockReset().mockImplementation(async (_uid: string, candidate: ActiveWorkout) => ({
      session: candidate,
      sessionRevision: 'revision-claimed',
    }))
    loadActiveSessionFromServer.mockReset().mockResolvedValue({ session: null, sessionRevision: null })
    saveActiveSession.mockReset().mockResolvedValue({ sessionRevision: 'revision-saved' })
    discardStaleSessionLifecycle.mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('restores an unsaved edit after full restart using its original base revision', async () => {
    const local = structuredClone(editableRemoteSession)
    local.exercises[0].sets[0].reps = '7'
    writeActiveSessionBackup('user-1', local, { baseRevision: 'revision-initial', unsynced: true })
    const { result } = renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('7')
    expect(saveActiveSession).toHaveBeenCalledWith('user-1', expect.objectContaining({ sessionId: local.sessionId }), 'revision-initial')
    expect(result.current.activeSessionSyncStatus).toBe('idle')
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ baseRevision: 'revision-saved', unsynced: false })
  })

  it.each([null, { ...editableRemoteSession, sessionId: 'replacement-session' }])(
    'keeps a closed or replaced draft for review without reopening it: %j', async (authoritative) => {
      const current = { session: authoritative, sessionRevision: authoritative ? 'replacement-revision' : null }
      const { result, unmount } = openEditableSession()
      const logged = logSet()
      act(() => listener.current?.({ ...current, fromCache: true, hasPendingWrites: false }))
      expect(useWorkoutStore.getState().active).toBe(logged)
      act(() => listener.current?.({ ...current, fromCache: false, hasPendingWrites: false }))
      expect(useWorkoutStore.getState().active).toBeNull()
      expect(useWorkoutStore.getState().displaced?.session).toEqual(logged)
      expect(result.current.beginClosure('discard', logged)).toBeNull()
      await act(async () => result.current.retryActiveSessionSync())
      await act(async () => unmount())
      expect(saveActiveSession).not.toHaveBeenCalled()

      useWorkoutStore.getState().clearWorkout()
      const restored = renderHook(() => useActiveSession('user-1'))
      expect(useWorkoutStore.getState().displaced?.session).toEqual(logged)
      expect(useWorkoutStore.getState().active).toBeNull()
      await act(async () => restored.result.current.startNewSession())
      expect(claimActiveSession).not.toHaveBeenCalled()
      loadActiveSessionFromServer.mockResolvedValueOnce(current)
      await act(async () => { await restored.result.current.reloadCurrentSession() })
      expect(useWorkoutStore.getState().displaced).toBeNull()
      expect(useWorkoutStore.getState().active?.sessionId ?? null).toBe(authoritative?.sessionId ?? null)
      expect(readActiveSessionBackupRecord('user-1')?.session.sessionId ?? null).toBe(authoritative?.sessionId ?? null)
      expect(saveActiveSession).not.toHaveBeenCalled()
    },
  )

  it.each(['owned', 'other tab'])('retires only the %s backup after reviewing a newer edit held in memory', async owner => {
    const { unmount } = openEditableSession()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
    const storage = refuseBackupWrites()
    const logged = logSet()
    act(() => listener.current?.({ ...initialSnapshot, session: null, sessionRevision: null }))
    expect(useWorkoutStore.getState().displaced?.session).toBe(logged)
    unmount()
    storage.mockRestore()
    if (owner === 'other tab') {
      writeActiveSessionBackup('user-1', editableRemoteSession, { baseRevision: 'other', unsynced: true })
    }
    const { result } = renderHook(() => useActiveSession('user-1'))
    await act(async () => { await result.current.reloadCurrentSession() })
    const saved = readActiveSessionBackupRecord('user-1')
    if (owner === 'owned') expect(saved).toBeNull()
    else expect(saved).toMatchObject({ baseRevision: 'other', unsynced: true })
  })

  it.each(['before', 'after'])('protects the review when a second workout has a pending finish %s displacement', async timing => {
    const { unmount } = openEditableSession()
    const logged = logSet()
    saveActiveSession.mockRejectedValueOnce(new Error('offline'))
    await act(async () => unmount())
    const session = { ...editableRemoteSession, sessionId: 'other-session' }
    const intent = { session, action: 'finish' as const, createdAt: 123, sessionRevision: 'other-revision' }
    const latest = { session, sessionRevision: intent.sessionRevision }
    const today = renderHook(() => usePassiveActiveSessionSync('user-1'))
    if (timing === 'before') writeWorkoutClosureIntent('user-1', intent)
    act(() => listener.current?.({ ...initialSnapshot, ...latest }))
    if (timing === 'after') writeWorkoutClosureIntent('user-1', intent)
    today.unmount()
    const { result } = renderHook(() => useActiveSession('user-1'))
    expect(useWorkoutStore.getState().displaced?.session).toEqual(logged)
    expect(result.current.closureIntent).toBeNull()
    expect(readActiveSessionBackupRecord('user-1')?.session).toEqual(logged)
    loadActiveSessionFromServer.mockResolvedValueOnce(latest)
    await act(async () => { await result.current.reloadCurrentSession() })
    expect(useWorkoutStore.getState().displaced).toBeNull()
    expect(result.current.closureIntent).toEqual(intent)
    expect(readWorkoutClosureIntent('user-1')).toEqual(intent)
  })

  it.each(['readable', 'unreadable'])('flushes an edit before debounce with %s storage on navigation', async (storage) => {
    vi.useFakeTimers()
    const { unmount } = openEditableSession()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    if (storage === 'unreadable') {
      vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new DOMException('Denied', 'SecurityError') })
    }
    await act(async () => unmount())
    expect(saveActiveSession).toHaveBeenCalledWith('user-1', expect.objectContaining({
      exercises: [expect.objectContaining({ sets: [expect.objectContaining({ reps: '9' })] })],
    }), 'revision-initial')
    if (storage === 'readable') expect(readActiveSessionBackupRecord('user-1')?.unsynced).toBe(false)
  })

  it.each([
    ['no backup', null],
    ['an older edit', editableRemoteSession],
    ['a previous session', { ...editableRemoteSession, sessionId: 'earlier-session' }],
  ] as const)('sends the last logged set on navigation when full storage leaves %s', async (_case, stale) => {
    vi.useFakeTimers()
    if (stale) {
      const previousSession = stale.sessionId !== editableRemoteSession.sessionId
      writeActiveSessionBackup('user-1', stale, {
        baseRevision: 'revision-old', unsynced: previousSession,
        ...(previousSession ? { unanswered: ['previous-attempt'] } : {}),
      })
    }
    refuseBackupWrites()
    const { result, unmount } = openEditableSession()
    if (stale && stale.sessionId !== editableRemoteSession.sessionId) {
      expect(useWorkoutStore.getState().displaced?.session.sessionId).toBe(stale.sessionId)
      loadActiveSessionFromServer.mockResolvedValueOnce(initialSnapshot)
      await act(async () => { await result.current.reloadCurrentSession() })
    }
    logSet()
    await act(async () => unmount())

    expect(saveActiveSession).toHaveBeenCalledExactlyOnceWith('user-1', expect.objectContaining({
      exercises: [expect.objectContaining({ sets: [expect.objectContaining({ done: true, completedAt: Date.now() })] })],
    }), 'revision-initial')
  })

  it.each([null, 'user-2'])('drops the navigation write when the signed-in user changes to %s', async (uid) => {
    const { unmount } = openEditableSession()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    unmount()
    useAuthStore.getState().setUser(uid ? { uid } as User : null)
    await act(async () => { await Promise.resolve() })
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it.each(['empty', 'older snapshot'])('keeps the set locally when %s storage recovers before an offline navigation', async (initial) => {
    const empty = initial === 'empty' ? refuseBackupWrites() : null
    const { unmount } = openEditableSession()
    const full = empty ?? refuseBackupWrites()
    logSet()
    expect.soft(warnsBeforeUnload()).toBe(true)
    full.mockRestore()
    saveActiveSession.mockRejectedValueOnce(new Error('offline'))
    await act(async () => unmount())
    expect(warnsBeforeUnload()).toBe(false)
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({
      session: useWorkoutStore.getState().active, unsynced: true, baseRevision: 'revision-initial',
      unanswered: ['revision-lost-answer'],
    })
  })

  it('keeps a set in memory through Today and retries against its original revision when both saves failed', async () => {
    const { logged } = await leaveWithUnsavedSet()
    const today = renderHook(() => usePassiveActiveSessionSync('user-1'))
    act(() => listener.current?.(initialSnapshot))
    expect(useWorkoutStore.getState().active).toEqual(logged)
    expect.soft(warnsBeforeUnload()).toBe(true)
    today.unmount()

    saveActiveSession.mockRejectedValueOnce(new Error('unavailable'))
    const resumed = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({ ...initialSnapshot, fromCache: true }))
    expect(resumed.result.current.ready).toBe(true)
    expect(resumed.result.current.activeSessionSyncStatus).toBe('unsaved')
    await act(async () => listener.current?.(initialSnapshot))
    expect(resumed.result.current.activeSessionSyncStatus).toBe('unsaved')
    await act(async () => listener.current?.(initialSnapshot))
    expect(saveActiveSession).toHaveBeenCalledTimes(2)
    expect.soft(warnsBeforeUnload()).toBe(true)
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(saveActiveSession).toHaveBeenNthCalledWith(3, 'user-1', logged, 'revision-initial', ['revision-lost-answer'])
    expect(resumed.result.current.activeSessionSyncStatus).toBe('idle')
    expect(warnsBeforeUnload()).toBe(false)

    await act(async () => resumed.unmount())
    renderHook(() => usePassiveActiveSessionSync('user-1'))
    const newer = { ...logged, label: 'Edited elsewhere' }
    act(() => listener.current?.({ ...initialSnapshot, session: newer, sessionRevision: 'revision-newer' }))
    expect(useWorkoutStore.getState().active).toEqual(newer)
    expect(saveActiveSession).toHaveBeenCalledTimes(3)
  })

  it('keeps its own volatile edit and revision separate from another tab’s draft until explicit reload', async () => {
    const { full, logged } = await leaveWithUnsavedSet()
    full.mockRestore()
    saveActiveSession.mockRejectedValueOnce(new ActiveSessionConflictError())
    const other = writeActiveSessionBackup('user-1', { ...editableRemoteSession, label: 'Draft in tab B' }, {
      baseRevision: 'revision-b', unsynced: true, unanswered: ['other-attempt'],
    })
    const newer = { ...editableRemoteSession, label: 'Server edit' }
    const snapshot = { session: newer, sessionRevision: 'revision-b', fromCache: false, hasPendingWrites: false }
    const resumed = renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.(snapshot))
    expect(saveActiveSession).toHaveBeenNthCalledWith(2, 'user-1', logged, 'revision-initial', ['revision-lost-answer'])
    expect(readActiveSessionBackupRecord('user-1')).toEqual(other)
    expect(resumed.result.current.activeSessionSyncStatus).toBe('conflict')
    expect(useWorkoutStore.getState().active).toEqual(logged)
    loadActiveSessionFromServer.mockResolvedValueOnce(snapshot)
    await act(async () => { await resumed.result.current.reloadCurrentSession() })
    expect(useWorkoutStore.getState().active).toMatchObject(newer)
    expect(readActiveSessionBackupRecord('user-1')).toEqual(other)
    expect(resumed.result.current.activeSessionSyncStatus).toBe('idle')
    await act(async () => resumed.unmount())
    expect(saveActiveSession).toHaveBeenCalledTimes(2)
  })

  it.each(['before logging', 'during the final save'])('checks for closure on return when storage was blocked %s', async (when) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { unmount } = openEditableSession()
    const pending = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(pending.promise)
    const stored = when === 'during the final save' ? logSet() : null
    if (stored) await act(async () => unmount())
    const deny = () => { throw new DOMException('Denied', 'SecurityError') }
    const read = vi.spyOn(window.localStorage, 'getItem').mockImplementation(deny)
    const write = vi.spyOn(window.localStorage, 'setItem').mockImplementation(deny)
    const logged = stored ?? logSet()
    if (!stored) await act(async () => unmount())
    await act(async () => pending.reject(new Error('unavailable')))
    const today = renderHook(() => usePassiveActiveSessionSync('user-1'))
    act(() => listener.current?.(initialSnapshot))
    today.unmount()
    const { result } = renderHook(() => useActiveSession('user-1'))
    expect(result.current.closureState).toBe('storage_unreadable')
    expect(useWorkoutStore.getState().active).toEqual(logged)
    expect(saveActiveSession).toHaveBeenCalledTimes(1)

    read.mockRestore()
    write.mockRestore()
    act(() => result.current.retryClosureRead())
    await act(async () => listener.current?.(initialSnapshot))
    expect(saveActiveSession).toHaveBeenNthCalledWith(2, 'user-1', logged, 'revision-initial')
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ session: logged, unsynced: false, baseRevision: 'revision-saved' })
  })

  it('does not acknowledge a newer edit when a manual retry succeeds during its debounce', async () => {
    vi.useFakeTimers()
    const { result, unmount } = openEditableSession()
    refuseBackupWrites()
    const first = logSet()
    const retry = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(retry.promise)
    await act(async () => { void result.current.retryActiveSessionSync() })
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
    await act(async () => retry.resolve({ sessionRevision: 'first' }))
    act(() => listener.current?.({ ...initialSnapshot, session: first, sessionRevision: 'first' }))
    expect(result.current.activeSessionSyncStatus).toBe('unsaved')
    expect.soft(warnsBeforeUnload()).toBe(true)
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('8')
    await act(async () => unmount())
    expect(saveActiveSession).toHaveBeenNthCalledWith(2, 'user-1', useWorkoutStore.getState().active, 'first')
  })

  it.each(['Today', 'workout', 'Today with disk copy'])('retires an older draft once %s confirms the exact set despite a lost reply', async (screen) => {
    const { unmount } = openEditableSession()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
    if (screen !== 'Today with disk copy') refuseBackupWrites()
    saveActiveSession.mockRejectedValueOnce(new Error('offline'))
    const logged = logSet()
    await act(async () => unmount())
    if (screen !== 'workout') renderHook(() => usePassiveActiveSessionSync('user-1'))
    else renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({ ...initialSnapshot, session: logged, sessionRevision: 'revision-lost-answer' }))
    expect(readActiveSessionBackupRecord('user-1')?.unsynced).not.toBe(true)
    act(() => listener.current?.({ ...initialSnapshot, sessionRevision: 'newer' }))
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].done).toBe(false)
  })

  it('never retries a memory-only edit against a missing revision that could create a deleted session', async () => {
    const { result, unmount } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({ ...initialSnapshot, sessionRevision: null }))
    refuseBackupWrites()
    logSet()
    await act(async () => result.current.retryActiveSessionSync())
    expect(result.current.activeSessionSyncStatus).toBe('conflict')
    await act(async () => unmount())
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it.each([null, { ...editableRemoteSession, sessionId: 'replacement' }])(
    'keeps a memory-only edit for review on Today after confirmed removal: %j', async (session) => {
      const { logged } = await leaveWithUnsavedSet()
      const today = renderHook(() => usePassiveActiveSessionSync('user-1'))
      const snapshot = { session, sessionRevision: session && 'replacement-revision', fromCache: false, hasPendingWrites: false }
      act(() => listener.current?.({ ...snapshot, fromCache: true }))
      expect(useWorkoutStore.getState().active).toEqual(logged)
      act(() => listener.current?.(snapshot))
      expect(useWorkoutStore.getState().active).toBeNull()
      expect(useWorkoutStore.getState().displaced?.session).toBe(logged)
      expect.soft(warnsBeforeUnload()).toBe(true)
      today.unmount()
      const { result } = renderHook(() => useActiveSession('user-1'))
      await act(async () => listener.current?.(snapshot))
      expect(useWorkoutStore.getState().displaced?.session).toBe(logged)
      loadActiveSessionFromServer.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(snapshot)
      await act(async () => { expect(await result.current.reloadCurrentSession()).toBe(false) })
      expect(useWorkoutStore.getState().displaced?.session).toBe(logged)
      await act(async () => { expect(await result.current.reloadCurrentSession()).toBe(true) })
      expect(useWorkoutStore.getState().active?.sessionId ?? null).toBe(session?.sessionId ?? null)
      expect(useWorkoutStore.getState().displaced).toBeNull()
      expect(warnsBeforeUnload()).toBe(false)
      expect(saveActiveSession).toHaveBeenCalledTimes(1)
    },
  )

  it('preserves the last local draft if the final write conflicts with the server', async () => {
    const { unmount } = openEditableSession()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    const draft = readActiveSessionBackupRecord('user-1')
    refuseBackupWrites()
    logSet()
    saveActiveSession.mockRejectedValueOnce(new ActiveSessionConflictError())
    await act(async () => unmount())
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
    expect(readActiveSessionBackupRecord('user-1')).toEqual(draft)
  })

  it.each(['pending', 'saved', 'unanswered'])('resumes the logged set when storage filled up after a %s edit', async (first) => {
    vi.useFakeTimers()
    if (first === 'unanswered') saveActiveSession.mockRejectedValueOnce(new Error('offline'))
    const { unmount } = openEditableSession()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    if (first !== 'pending') await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    saveActiveSession.mockClear()
    refuseBackupWrites()
    const logged = logSet()
    await act(async () => unmount())
    expect(saveActiveSession.mock.calls).toEqual([[
      'user-1', logged, first === 'saved' ? 'revision-saved' : 'revision-initial',
      ...(first === 'unanswered' ? [['revision-lost-answer']] : []),
    ]])

    useWorkoutStore.getState().clearWorkout()
    renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: logged, sessionRevision: 'revision-saved', fromCache: false, hasPendingWrites: false,
    }))
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0]).toMatchObject({ reps: '9', done: true })
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
  })

  it.each(['finish', 'discard'] as const)('leaves a pending %s alone when navigating without a backup', async (action) => {
    refuseBackupWrites()
    const { unmount } = openEditableSession()
    const intent = { action, session: logSet(), createdAt: Date.now() }
    unmount()
    writeWorkoutClosureIntent('user-1', intent)
    await act(async () => { await Promise.resolve() })
    expect(saveActiveSession).not.toHaveBeenCalled()
    expect(readWorkoutClosureIntent('user-1')).toEqual(intent)
  })

  it.each(['finish', 'discard'] as const)('never resends an edit while %s is unconfirmed or closed and storage fails', async (action) => {
    refuseBackupWrites()
    const { result, unmount } = openEditableSession()
    logSet()
    expect.soft(warnsBeforeUnload()).toBe(true)
    act(() => {
      result.current.beginClosure(action)
      result.current.markClosureUnconfirmed()
    })
    expect.soft(warnsBeforeUnload()).toBe(false)
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new DOMException('Denied', 'SecurityError') })
    await act(async () => window.dispatchEvent(new Event('pagehide')))
    expect(saveActiveSession).not.toHaveBeenCalled()
    act(() => result.current.confirmClosure())
    expect(warnsBeforeUnload()).toBe(false)
    await act(async () => unmount())
    expect(useWorkoutStore.getState().active).toBeNull()
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it.each([
    ['server-session', 'navigation'],
    ['next-session', 'navigation'],
    ['server-session', 'pagehide'],
  ])('preserves a newer draft of %s from another tab on %s', async (sessionId, event) => {
    const { unmount } = openEditableSession()
    logSet()
    const other = { ...editableRemoteSession, sessionId, label: 'Edited elsewhere' }
    writeActiveSessionBackup('user-1', other, { baseRevision: 'revision-other', unsynced: true })
    if (event === 'pagehide') window.dispatchEvent(new Event('pagehide'))
    await act(async () => unmount())
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({
      session: other, baseRevision: 'revision-other', unsynced: true,
    })
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it('does not send an older navigation snapshot over a newer edit in memory', async () => {
    const { unmount } = openEditableSession()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    unmount()
    useWorkoutStore.getState().updateSet(0, 0, 'reps', '10')
    await act(async () => { await Promise.resolve() })
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it.each(['same', 'different'])('keeps the other tab revision on immediate remount with %s set values', async (values) => {
    const { unmount } = openEditableSession()
    logSet()
    unmount()
    const next = values === 'same' ? useWorkoutStore.getState().active! : { ...editableRemoteSession, label: 'Newer draft' }
    writeActiveSessionBackup('user-1', next, { baseRevision: 'revision-other', unsynced: true })
    renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-other', fromCache: false, hasPendingWrites: false,
    }))
    expect(saveActiveSession.mock.calls.map((call) => call[2])).toEqual(['revision-other'])
    expect(useWorkoutStore.getState().active).toMatchObject(next)
  })

  it('does not rebase the queued edit onto a newer server revision that already contains it', async () => {
    refuseBackupWrites()
    const { unmount } = openEditableSession()
    const logged = logSet()
    unmount()
    renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: logged, sessionRevision: 'revision-newer', fromCache: false, hasPendingWrites: false,
    }))
    expect(saveActiveSession).not.toHaveBeenCalled()
    expect(useWorkoutStore.getState().active).toMatchObject(logged)
  })

  it.each([
    ['saved', 'revision-other'],
    ['unanswered', 'revision-other'],
    ['saved', 'revision-initial'],
    ['unanswered', 'revision-initial'],
  ])('keeps a pending attempt from another tab after a late %s write on %s', async (outcome, baseRevision) => {
    const pending = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(pending.promise)
    const { unmount } = openEditableSession()
    logSet()
    await act(async () => unmount())
    const other = { baseRevision, unsynced: true, unanswered: ['other-attempt'] }
    writeActiveSessionBackup('user-1', useWorkoutStore.getState().active!, other)
    await act(async () => {
      if (outcome === 'saved') pending.resolve({ sessionRevision: 'old-reply' })
      else pending.reject(new Error('offline'))
    })
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject(other)
  })

  it.each(['finish', 'discard'] as const)('does not apply an old %s confirmation to the next account', (action) => {
    const { result, unmount } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({ session: remoteSession, sessionRevision: 'one', fromCache: false, hasPendingWrites: false }))
    act(() => { result.current.beginClosure(action, remoteSession) })
    const confirm = result.current.confirmClosure
    const original = readActiveSessionBackupRecord('user-1')
    unmount()
    useAuthStore.getState().setUser({ uid: 'user-2' } as User)
    const other = { ...editableRemoteSession, sessionId: 'private-workout', label: 'Second user' }
    useWorkoutStore.getState().hydrateFromDoc(other)
    const second = writeActiveSessionBackup('user-2', other, { baseRevision: 'two', unsynced: true })

    act(() => confirm())

    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(readActiveSessionBackupRecord('user-1')).toEqual(original)
    expect(readActiveSessionBackupRecord('user-2')).toEqual(second)
    expect(useWorkoutStore.getState().active?.sessionId).toBe(other.sessionId)
  })

  it.each(['available', 'full'])('ignores a navigation reply with %s storage after the account changes', async (storage) => {
    const pending = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(pending.promise)
    const { unmount } = openEditableSession()
    if (storage === 'full') refuseBackupWrites()
    logSet()
    expect.soft(warnsBeforeUnload()).toBe(storage === 'full')
    await act(async () => unmount())
    const backup = readActiveSessionBackupRecord('user-1')
    useAuthStore.getState().setUser({ uid: 'user-2' } as User)
    await act(async () => pending.resolve({ sessionRevision: 'old-reply' }))
    if (storage === 'full') {
      renderHook(() => useActiveSession('user-2'))
      await act(async () => { window.dispatchEvent(new Event('pagehide')) })
      expect(useWorkoutStore.getState().active).toBeNull()
      expect(warnsBeforeUnload()).toBe(false)
      expect(saveActiveSession).toHaveBeenCalledTimes(1)
    }
    expect(readActiveSessionBackupRecord('user-1')).toEqual(backup)
    expect(readActiveSessionBackupRecord('user-2')).toBeNull()
  })

  it.each([
    ['edit', 'saved', false],
    ['edit', 'lost answer', false],
    ['undo', 'saved', false],
    ['undo', 'saved', true],
    ['undo', 'lost answer', true],
  ] as const)('sends the last %s from Today with full storage (previous save: %s, seen by another tab: %s)', async (change, outcome, seen) => {
    vi.useFakeTimers()
    const blocked = refuseBackupWrites()
    const pending = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(pending.promise)
    const { unmount } = openEditableSession()
    if (change === 'undo') logSet()
    else act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    const submitted = useWorkoutStore.getState().active!
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    const lastEdit = logSet()
    unmount()
    renderHook(() => usePassiveActiveSessionSync('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
    const lost = outcome === 'lost answer'
    if (seen) {
      blocked.mockRestore()
      const baseRevision = lost ? 'revision-lost-answer' : 'revision-first'
      writeActiveSessionBackup('user-1', submitted, { baseRevision, unsynced: false })
      refuseBackupWrites()
    }
    await act(async () => {
      if (lost) pending.reject(new Error('offline'))
      else pending.resolve({ sessionRevision: 'revision-first' })
    })
    expect(saveActiveSession.mock.calls[1]).toEqual(lost
      ? ['user-1', lastEdit, 'revision-initial', ['revision-lost-answer']]
      : ['user-1', lastEdit, 'revision-first'])
  })

  it.each(['available', 'full'])('serializes a remount behind the pending navigation write with %s storage', async (storage) => {
    if (storage === 'full') refuseBackupWrites()
    const pending = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockImplementationOnce(() => pending.promise)
    const first = openEditableSession()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    first.unmount()
    await act(async () => { await Promise.resolve() })
    const second = renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    await act(async () => pending.resolve({ sessionRevision: 'navigation-revision' }))
    expect(saveActiveSession.mock.calls.map((call) => call[2])).toEqual(['revision-initial', 'navigation-revision'])
    expect(second.result.current.activeSessionSyncStatus).toBe('idle')
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('9')
  })

  it('still reports a genuine server conflict after restart without replacing local edits', async () => {
    const local = structuredClone(editableRemoteSession)
    local.exercises[0].sets[0].reps = '7'
    writeActiveSessionBackup('user-1', local, { baseRevision: 'revision-initial', unsynced: true })
    saveActiveSession.mockRejectedValue(new ActiveSessionConflictError())
    const { result } = renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'other-device-revision', fromCache: false, hasPendingWrites: false,
    }))
    expect(saveActiveSession.mock.calls[0][2]).toBe('revision-initial')
    expect(result.current.activeSessionSyncStatus).toBe('conflict')
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('7')
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ baseRevision: 'revision-initial', unsynced: true })
  })

  it('restores dirty backup even when passive Dashboard sync already hydrated the older server copy', async () => {
    const local = structuredClone(editableRemoteSession)
    local.exercises[0].sets[0].reps = '7'
    writeActiveSessionBackup('user-1', local, { baseRevision: 'revision-initial', unsynced: true })
    useWorkoutStore.getState().hydrateFromDoc(editableRemoteSession)
    renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('7')
    expect(saveActiveSession.mock.calls[0][2]).toBe('revision-initial')
  })

  it('leaves an edit to its pending save when the first server snapshot arrives late, instead of sending it twice', async () => {
    vi.useFakeTimers()
    // A just-started session: hydrated and backed up from the confirmed start, its server snapshot not yet in.
    useWorkoutStore.getState().hydrateFromDoc(editableRemoteSession)
    writeActiveSessionBackup('user-1', editableRemoteSession, { baseRevision: 'revision-initial', unsynced: false })
    renderHook(() => useActiveSession('user-1'))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))

    await act(async () => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    expect(saveActiveSession).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
    expect(saveActiveSession.mock.calls[0]![1].exercises[0].sets[0].reps).toBe('7')
    expect(saveActiveSession.mock.calls[0]![2]).toBe('revision-initial')

    // The echo of that save arrives while the next edit waits for its own save.
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
    const saved = { ...editableRemoteSession, exercises: [{ ...editableRemoteSession.exercises[0]!, sets: [{ weight: '80', reps: '7', done: false }] }] }
    await act(async () => listener.current?.({ session: saved, sessionRevision: 'revision-saved', fromCache: false, hasPendingWrites: false }))
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saveActiveSession).toHaveBeenCalledTimes(2)
    expect(saveActiveSession.mock.calls[1]![2]).toBe('revision-saved')
  })

  it('sends an edit again on a late server snapshot once its debounced save has run and failed', async () => {
    vi.useFakeTimers()
    useWorkoutStore.getState().hydrateFromDoc(editableRemoteSession)
    writeActiveSessionBackup('user-1', editableRemoteSession, { baseRevision: 'revision-initial', unsynced: false })
    renderHook(() => useActiveSession('user-1'))
    saveActiveSession.mockRejectedValueOnce(new Error('offline'))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saveActiveSession).toHaveBeenCalledTimes(1)

    await act(async () => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    expect(saveActiveSession).toHaveBeenCalledTimes(2)
    expect(saveActiveSession.mock.calls[1]![1].exercises[0].sets[0].reps).toBe('7')
  })

  it('does not persist the active session again when only the local rest timer changes', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession,
      sessionRevision: 'revision-initial',
      fromCache: false,
      hasPendingWrites: false,
    }))
    saveActiveSession.mockClear()

    act(() => useWorkoutStore.getState().startRestTimer(90, 500))
    await act(async () => { await vi.advanceTimersByTimeAsync(500) })

    expect(saveActiveSession).not.toHaveBeenCalled()
    expect(result.current.activeSessionSyncStatus).toBe('idle')
  })

  it('retains unsaved reps through stale-session review and continuation after restart', async () => {
    const remote = { ...editableRemoteSession, startedAt: staleRemoteSession.startedAt }
    const local = structuredClone(remote)
    local.exercises[0].sets[0].reps = '7'
    writeActiveSessionBackup('user-1', local, { baseRevision: 'revision-initial', unsynced: true })
    const { result } = renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: remote, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    expect(result.current.staleSession).not.toBeNull()
    expect(readActiveSessionBackupRecord('user-1')?.unsynced).toBe(true)
    await act(async () => { await result.current.continueStaleSession() })
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('7')
    expect(saveActiveSession.mock.calls[0][2]).toBe('revision-initial')
  })

  it('does not adopt a different tab backup revision while its own edit is pending', async () => {
    vi.useFakeTimers()
    renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    // localStorage is shared by tabs, but this hook did not observe/accept this edit.
    writeActiveSessionBackup('user-1', editableRemoteSession, { baseRevision: 'other-tab-revision', unsynced: false })
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saveActiveSession.mock.calls[0][2]).toBe('revision-initial')
  })

  it.each([
    ['offline finish', 'same visit', 1, false],
    ['rejected finish', 'same visit', 1, false],
    ['conflict reload', 'same visit', 1, false],
    ['offline finish', 'return', 1, true],
    ['rejected finish', 'return', 1, true],
    ['conflict reload', 'return', 1, true],
    ['rejected finish', 'reload', 1, true],
    ['rejected finish', 'return', 0, false],
    ['rejected finish', 'reload', 0, false],
  ] as const)('checks age before editing after %s (%s at 12h + %i ms)', async (reason, entry, elapsed, needsReview) => {
    vi.useFakeTimers()
    const boundary = editableRemoteSession.startedAt + MAX_ACTIVE_SESSION_AGE_MS
    let hook = openEditableSession()
    if (entry === 'same visit') vi.setSystemTime(boundary + 1)
    act(() => { hook.result.current.beginClosure('finish') })
    if (entry !== 'same visit') {
      act(() => hook.result.current.markClosureUnconfirmed())
      const reload = entry === 'reload'
      if (reload) hook.unmount()
      else await changeVisibility('hidden')
      vi.setSystemTime(boundary + elapsed)
      if (reload) hook = openEditableSession()
      else await changeVisibility('visible')
      expect(hook.result.current.staleSession).toBeNull()
      expect(hook.result.current.closureState).toBe('closure_unconfirmed')
      vi.setSystemTime(boundary + 1)
    }
    const { result } = hook
    const intent = result.current.closureIntent!
    act(() => listener.current?.(initialSnapshot))
    if (reason === 'offline finish') {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      await act(async () => { await result.current.prepareFinishClosure(intent) })
    } else if (reason === 'rejected finish') {
      await act(async () => { await result.current.markClosureError(Object.assign(new Error('rejected'), { kind: 'definitive' as const, status: 400 })) })
    } else {
      loadActiveSessionFromServer.mockResolvedValueOnce(initialSnapshot)
      await act(async () => { await result.current.reloadCurrentSession() })
    }
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(!!result.current.staleSession).toBe(needsReview)
    act(() => listener.current?.(initialSnapshot))
    expect(!!result.current.staleSession).toBe(needsReview)
    await changeVisibility('hidden')
    await changeVisibility('visible')
    expect(result.current.staleSession).not.toBeNull()
  })

  it('does not interrupt a set on the first save acknowledgement after twelve hours', async () => {
    vi.useFakeTimers()
    const { result } = openEditableSession()
    vi.setSystemTime(editableRemoteSession.startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1)
    const logged = logSet()
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    act(() => listener.current?.({ ...initialSnapshot, session: logged, sessionRevision: 'revision-saved' }))
    expect(result.current.staleSession).toBeNull()
    await changeVisibility('hidden')
    await changeVisibility('visible')
    expect(result.current.staleSession).not.toBeNull()
    expect(useWorkoutStore.getState().active).toEqual(logged)
  })

  it('checks a restored offline edit before allowing another set without a server answer', async () => {
    const local = { ...editableRemoteSession, startedAt: staleRemoteSession.startedAt }
    writeActiveSessionBackup('user-1', local, { baseRevision: 'revision-initial', unsynced: true })
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({ ...initialSnapshot, session: null, fromCache: true }))
    expect(result.current.ready).toBe(true)
    expect(result.current.staleSession).not.toBeNull()
    expect(useWorkoutStore.getState().active).toMatchObject(local)
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it('checks age on return without writing over a newer tab or interrupting an open set', async () => {
    vi.useFakeTimers()
    const { result } = openEditableSession()
    const boundary = editableRemoteSession.startedAt + MAX_ACTIVE_SESSION_AGE_MS
    await changeVisibility('hidden')
    vi.setSystemTime(boundary)
    await changeVisibility('visible')
    expect(result.current.staleSession).toBeNull()
    vi.setSystemTime(boundary + 1)
    expect(result.current.staleSession).toBeNull()
    await changeVisibility('hidden')
    writeActiveSessionBackup('user-1', editableRemoteSession, { baseRevision: 'newer', unsynced: false })
    const saved = readActiveSessionBackupRecord('user-1')
    await changeVisibility('visible')

    expect(result.current.staleSession).not.toBeNull()
    expect(readActiveSessionBackupRecord('user-1')).toEqual(saved)
    expect(saveActiveSession).not.toHaveBeenCalled()
    const renewed = { ...editableRemoteSession, startedAt: Date.now() }
    act(() => listener.current?.({ ...initialSnapshot, session: renewed, sessionRevision: 'newer' }))
    expect(result.current.staleSession).toBeNull()
    expect(useWorkoutStore.getState().active).toMatchObject(renewed)
  })

  it('continues the latest unsent set on return, even if the old snapshot arrives while saving', async () => {
    vi.useFakeTimers()
    const { result } = openEditableSession()
    saveActiveSession.mockRejectedValueOnce(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const logged = logSet()
    await changeVisibility('hidden')
    vi.setSystemTime(logged.startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1)
    await changeVisibility('visible')
    expect(result.current.staleSession).not.toBeNull()
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
    const reply = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(reply.promise)
    await act(async () => { void result.current.continueStaleSession() })
    await act(async () => listener.current?.(initialSnapshot))
    const duringSave = result.current.staleSession
    await act(async () => reply.resolve({ sessionRevision: 'resumed' }))
    expect(duringSave).toBeNull()
    expect(result.current.staleSession).toBeNull()
    expect(saveActiveSession).toHaveBeenCalledTimes(2)
    expect(saveActiveSession.mock.lastCall?.[1]).toMatchObject({ ...logged, startedAt: Date.now() })
    expect(saveActiveSession.mock.lastCall?.[2]).toBe('revision-initial')
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ baseRevision: 'resumed', unsynced: false })
  })

  it.each(['finish', 'discard'] as const)('leaves a pending %s intact when the tab returns', async action => {
    vi.useFakeTimers()
    const { result } = openEditableSession()
    act(() => { result.current.beginClosure(action) })
    const intent = readWorkoutClosureIntent('user-1')
    expect(intent?.action).toBe(action)
    await changeVisibility('hidden')
    vi.setSystemTime(editableRemoteSession.startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1)
    await changeVisibility('visible')
    expect(result.current.staleSession).toBeNull()
    expect(readWorkoutClosureIntent('user-1')).toEqual(intent)
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it.each(['closure removed', 'next snapshot', 'another start', 'local edit'] as const)('remembers a return while another tab is closing the workout (%s)', async event => {
    vi.useFakeTimers()
    const { result } = openEditableSession()
    const other = { action: 'finish' as const, session: editableRemoteSession, createdAt: Date.now(), sessionRevision: 'revision-initial' }
    await changeVisibility('hidden')
    writeWorkoutClosureIntent('user-1', other)
    vi.setSystemTime(editableRemoteSession.startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1)
    await changeVisibility('visible')
    act(() => listener.current?.(initialSnapshot))
    expect(result.current.staleSession).toBeNull()
    expect(readWorkoutClosureIntent('user-1')).toEqual(other)
    if (event === 'another start') {
      act(() => listener.current?.({ ...initialSnapshot, session: { ...editableRemoteSession, startedAt: Date.now() }, sessionRevision: 'newer' }))
    }
    if (event === 'local edit') {
      act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
      await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    }
    clearWorkoutClosureIntent('user-1', other)
    if (event === 'next snapshot') act(() => listener.current?.(initialSnapshot))
    else act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'ironlog:workout-closure:user-1', newValue: null })))
    if (event === 'local edit') {
      expect(result.current.staleSession).toBeNull()
      expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('8')
      await changeVisibility('hidden')
      await changeVisibility('visible')
      expect(result.current.staleSession).not.toBeNull()
    } else {
      expect(!!result.current.staleSession).toBe(event !== 'another start')
      expect(saveActiveSession).not.toHaveBeenCalled()
    }
  })

  it('keeps the reviewed revision and the matching sets if discarding an old session is refused', async () => {
    vi.useFakeTimers()
    const { result } = openEditableSession()
    await changeVisibility('hidden')
    vi.setSystemTime(editableRemoteSession.startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1)
    await changeVisibility('visible')
    const revised = structuredClone(editableRemoteSession)
    revised.exercises[0].sets[0].reps = '9'
    act(() => listener.current?.({ ...initialSnapshot, session: revised, sessionRevision: 'revision-revised' }))
    expect(result.current.staleSession).not.toBeNull()
    const refusal = Object.assign(new WorkoutClosureError('definitive', 'rejected'), { kind: 'definitive', status: 400 })
    discardStaleSessionLifecycle.mockRejectedValueOnce(refusal)
    await act(async () => { await expect(result.current.discardStaleSession()).rejects.toBe(refusal) })
    expect(result.current.staleSession).not.toBeNull()
    expect(useWorkoutStore.getState().active).toMatchObject(revised)
    await act(async () => { await result.current.continueStaleSession() })
    expect(saveActiveSession.mock.lastCall?.[2]).toBe('revision-revised')
    expect(saveActiveSession.mock.lastCall?.[1].exercises[0].sets[0].reps).toBe('9')
  })

  it('keeps unsent entries for review if the workout closes while the return question is open', async () => {
    vi.useFakeTimers()
    const { result } = openEditableSession()
    saveActiveSession.mockRejectedValueOnce(new ActiveSessionConflictError())
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const logged = logSet()
    await changeVisibility('hidden')
    vi.setSystemTime(logged.startedAt + MAX_ACTIVE_SESSION_AGE_MS + 1)
    await changeVisibility('visible')
    expect(result.current.staleSession).not.toBeNull()
    act(() => listener.current?.({ ...initialSnapshot, session: null, sessionRevision: null }))
    expect(result.current.staleSession).toBeNull()
    expect(useWorkoutStore.getState().displaced?.session).toEqual(logged)
    expect(useWorkoutStore.getState().active).toBeNull()
  })

  it('does not rotate a saved revision when the tab is hidden or unloaded', async () => {
    openEditableSession()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const hide = async () => act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('pagehide'))
    })
    await hide()
    expect(saveActiveSession).not.toHaveBeenCalled()

    const pending = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(pending.promise)
    const logged = logSet()
    await hide()
    expect(saveActiveSession).toHaveBeenCalledWith('user-1', logged, 'revision-initial')
    await act(async () => pending.resolve({ sessionRevision: 'confirmed' }))
    await hide()
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ baseRevision: 'confirmed', unsynced: false })
  })

  it.each(['same set', 'later edit', 'undo', 'offline'] as const)('leaves during a pending save with %s', async scenario => {
    vi.useFakeTimers()
    const { unmount } = openEditableSession()
    const reply = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(reply.promise)
    logSet()
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    if (scenario === 'later edit') act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
    if (scenario === 'undo') {
      act(() => useWorkoutStore.getState().toggleSetDone(0, 0))
      act(() => listener.current?.(initialSnapshot))
    }
    unmount()
    await act(async () => {
      if (scenario === 'offline') reply.reject(new Error('offline'))
      else reply.resolve({ sessionRevision: 'confirmed' })
    })
    expect(saveActiveSession).toHaveBeenCalledTimes(scenario === 'same set' ? 1 : 2)
    const saved = readActiveSessionBackupRecord('user-1')
    expect(saved?.unsynced).toBe(false)
    expect(saved?.session.exercises[0].sets[0].done).toBe(scenario !== 'undo')
    expect(saved?.session.exercises[0].sets[0].reps).toBe(scenario === 'later edit' ? '8' : '5')
    expect(saved?.baseRevision).toBe(scenario === 'same set' ? 'confirmed' : 'revision-saved')
  })

  it('sends an edit whose save failed offline again when the browser is back online, and only then', async () => {
    vi.useFakeTimers()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession.mockRejectedValueOnce(new Error('offline'))
    renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saveActiveSession).toHaveBeenCalledTimes(1)

    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await Promise.resolve()
    })
    expect(saveActiveSession).toHaveBeenCalledTimes(2)
    expect(saveActiveSession.mock.calls[1][1].exercises[0].sets[0].reps).toBe('7')
    expect(saveActiveSession.mock.calls[1][2]).toBe('revision-initial')
    // The lost first attempt may have landed: the resend may overwrite it
    expect(saveActiveSession.mock.calls[1][3]).toEqual(['revision-lost-answer'])

    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await Promise.resolve()
    })
    expect(saveActiveSession).toHaveBeenCalledTimes(2)
    consoleError.mockRestore()
  })

  it('keeps every unanswered save with the backup, so a remount may still overwrite its own landed write', async () => {
    vi.useFakeTimers()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession.mockRejectedValue(new Error('offline'))
    const first = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    // Six lost answers in a row: none is dropped
    for (const reps of ['6', '7', '8', '9', '10', '11']) {
      act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', reps))
      await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    }
    expect(saveActiveSession).toHaveBeenCalledTimes(6)
    expect(readActiveSessionBackupRecord('user-1')?.unanswered).toHaveLength(6)

    first.unmount()
    // Let the last write settle, so the remount cannot reuse the in-memory lineage and must read the backup
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    const stored = readActiveSessionBackupRecord('user-1')!
    writeActiveSessionBackup('user-1', stored.session, { baseRevision: stored.baseRevision, unsynced: stored.unsynced, unanswered: [...stored.unanswered!, 'revision-from-backup'] })
    saveActiveSession.mockReset().mockResolvedValue({ sessionRevision: 'revision-after-remount' })
    renderHook(() => useActiveSession('user-1'))
    // The server holds the write whose answer was lost
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-lost-answer', fromCache: false, hasPendingWrites: false,
    }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '12'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    // The first save after the remount still carries them; a success then clears them
    expect(saveActiveSession.mock.calls[0]?.[3]).toEqual([...stored.unanswered!, 'revision-from-backup'])
    expect(readActiveSessionBackupRecord('user-1')?.unanswered).toBeUndefined()
    consoleError.mockRestore()
  })

  it('does not write its unanswered saves into another tab\'s backup', async () => {
    vi.useFakeTimers()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    const pending = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockImplementationOnce(() => pending.promise)
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    // Meanwhile another tab writes its own state into the shared backup
    const otherTab = { ...editableRemoteSession, exercises: [{ ...editableRemoteSession.exercises[0]!, sets: [{ weight: '90', reps: '3', done: false }] }] }
    writeActiveSessionBackup('user-1', otherTab, { baseRevision: 'revision-other-tab', unsynced: true })
    await act(async () => {
      pending.reject(new Error('offline'))
      await Promise.resolve()
    })
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ baseRevision: 'revision-other-tab', session: { exercises: [{ sets: [{ reps: '3' }] }] } })
    expect(readActiveSessionBackupRecord('user-1')?.unanswered).toBeUndefined()
    consoleError.mockRestore()
  })

  it('moves the base to the retry\'s revision when the server echoed our own lost write meanwhile', async () => {
    vi.useFakeTimers()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    saveActiveSession.mockRejectedValueOnce(new Error('offline'))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })

    const retry = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockImplementationOnce(() => retry.promise)
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await Promise.resolve()
    })
    // While the retry is out, the listener delivers the lost write: same content, our own revision
    const landed = { ...editableRemoteSession, exercises: [{ ...editableRemoteSession.exercises[0]!, sets: [{ weight: '80', reps: '7', done: false }] }] }
    act(() => listener.current?.({ session: landed, sessionRevision: 'revision-lost-answer', fromCache: false, hasPendingWrites: false }))
    await act(async () => {
      retry.resolve({ sessionRevision: 'revision-retry' })
      await Promise.resolve()
    })

    saveActiveSession.mockResolvedValueOnce({ sessionRevision: 'revision-next' })
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saveActiveSession.mock.calls.at(-1)?.[2]).toBe('revision-retry')
    consoleError.mockRestore()
  })

  it('leaves an unsent edit of another tab to that tab when the browser is back online', async () => {
    renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    // Another tab logged a set offline and marked the shared backup; this tab has no edit of its own.
    const otherTab = { ...editableRemoteSession, label: 'Edited in another tab' }
    writeActiveSessionBackup('user-1', otherTab, { baseRevision: 'revision-initial', unsynced: true })
    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await Promise.resolve()
    })
    expect(saveActiveSession).not.toHaveBeenCalled()
    expect(readActiveSessionBackupRecord('user-1')?.session.label).toBe('Edited in another tab')
  })

  it('waits for the server before editing a copy whose revision it does not know', async () => {
    vi.useFakeTimers()
    // Dashboard sync or a plan launch hydrated this copy; the backup belongs to an earlier session.
    useWorkoutStore.getState().hydrateFromDoc(editableRemoteSession)
    writeActiveSessionBackup('user-1', { ...editableRemoteSession, sessionId: 'earlier-session' }, {
      baseRevision: 'earlier-revision', unsynced: false,
    })
    const { result } = renderHook(() => useActiveSession('user-1'))

    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: null, fromCache: true, hasPendingWrites: false,
    }))
    expect(result.current.ready).toBe(false)

    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-server', fromCache: false, hasPendingWrites: false,
    }))
    expect(result.current.ready).toBe(true)
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saveActiveSession.mock.calls[0][2]).toBe('revision-server')
  })

  it.each(['save', 'workout listener', 'Today listener'])('keeps the newer confirmed set after a %s cannot update the device copy', async source => {
    vi.useFakeTimers()
    const first = openEditableSession()
    refuseBackupWrites()
    let close = first.unmount
    if (source === 'save') {
      act(() => useWorkoutStore.getState().updateSet(0, 0, 'weight', '125'))
      await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    } else {
      if (source === 'Today listener') {
        first.unmount()
        close = renderHook(() => usePassiveActiveSessionSync('user-1')).unmount
      }
      const edited = structuredClone(editableRemoteSession)
      edited.exercises[0].sets[0].weight = '125'
      act(() => listener.current?.({ ...initialSnapshot, session: edited, sessionRevision: 'revision-saved' }))
    }

    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].weight).toBe('125')
    close()
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({ ...initialSnapshot, fromCache: true }))
    expect(result.current.ready).toBe(true)
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].weight).toBe('125')
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    const last = saveActiveSession.mock.calls.at(-1)!
    expect(last[2]).toBe('revision-saved')
    expect(last[1].exercises[0].sets[0]).toMatchObject({ weight: '125', reps: '7' })
  })

  it.each(['same', 'newer', 'newer after quota recovery'])('edits exactly the cached contents paired with the %s backup revision', async version => {
    vi.useFakeTimers()
    const confirmed = structuredClone(editableRemoteSession)
    if (version !== 'same') confirmed.exercises[0].sets[0].weight = '125'
    if (version === 'newer after quota recovery') {
      const first = openEditableSession()
      const full = refuseBackupWrites()
      act(() => listener.current?.({ ...initialSnapshot, sessionRevision: 'intermediate' }))
      first.unmount()
      full.mockRestore()
    } else {
      useWorkoutStore.getState().hydrateFromDoc(editableRemoteSession)
    }
    writeActiveSessionBackup('user-1', confirmed, { baseRevision: 'revision-launch', unsynced: false })
    const { result } = renderHook(() => useActiveSession('user-1'))

    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: null, fromCache: true, hasPendingWrites: true,
    }))

    expect(result.current.ready).toBe(true)
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saveActiveSession.mock.calls[0]?.[2]).toBe('revision-launch')
    expect(saveActiveSession.mock.calls[0]?.[1].exercises[0].sets[0]).toMatchObject({
      weight: confirmed.exercises[0].sets[0].weight, reps: '7',
    })
  })

  it('does not let a late old-session acknowledgement rewind the replacement revision', async () => {
    vi.useFakeTimers()
    const pending = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockImplementationOnce(() => pending.promise)
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '6'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    act(() => {
      result.current.beginClosure('discard', useWorkoutStore.getState().active!)
      result.current.confirmClosure()
      listener.current?.({
        session: { ...editableRemoteSession, sessionId: 'replacement' },
        sessionRevision: 'replacement-revision', fromCache: false, hasPendingWrites: false,
      })
    })
    await act(async () => pending.resolve({ sessionRevision: 'late-old-revision' }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    expect(saveActiveSession.mock.calls[1][2]).toBe('replacement-revision')
  })

  it.each(['Push', '', ' Push '])('recognizes the saved snapshot regardless of property order and normalized label %j', async (label) => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useActiveSession('user-1'))
    await act(async () => { await result.current.startNewSession() })
    act(() => useWorkoutStore.getState().setLabel(label))
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    const local = useWorkoutStore.getState().active!
    // startWorkout inserts exercises before setLabel adds label; the server parser orders label first.
    const authoritative: ActiveWorkout = {
      sessionId: local.sessionId,
      startedAt: local.startedAt,
      templateId: local.templateId ?? null,
      label: local.label?.trim() || undefined,
      exercises: local.exercises,
    }
    await act(async () => {
      listener.current?.({ session: authoritative, sessionRevision: 'revision-saved', fromCache: false, hasPendingWrites: false })
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
    expect(readActiveSessionBackupRecord('user-1')?.unsynced).toBe(false)
  })

  it.each(['closed', 'replaced', 'reloaded'] as const)('protects the last set before Finish has a revision when %s', async mode => {
    const { result, unmount } = openEditableSession()
    const logged = logSet()
    const reply = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(reply.promise)
    let prepare: Promise<unknown> | undefined
    await act(async () => {
      const intent = result.current.beginClosure('finish')!
      if (mode !== 'reloaded') prepare = result.current.prepareFinishClosure(intent)
    })
    if (mode === 'reloaded') {
      unmount()
      useWorkoutStore.getState().clearWorkout()
      renderHook(() => useActiveSession('user-1'))
    }
    const session = mode === 'closed' ? null : { ...remoteSession, sessionId: 'other' }
    act(() => listener.current?.({ ...initialSnapshot, session, sessionRevision: session && 'other' }))
    if (prepare) await act(async () => {
      reply.reject(new ActiveSessionConflictError())
      expect(await prepare).toEqual({ status: 'failed' })
    })
    expect(useWorkoutStore.getState().displaced?.session).toEqual(logged)
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ session: logged, unsynced: true })
  })

  it.each([true, false])('keeps a newer set over an interrupted, unsent Finish (unsynced: %s)', async unsynced => {
    const newer = structuredClone(editableRemoteSession)
    newer.exercises[0].sets[0].reps = '9'
    writeWorkoutClosureIntent('user-1', { action: 'finish', session: editableRemoteSession, createdAt: Date.now() })
    const baseRevision = unsynced ? 'revision-initial' : 'revision-newer'
    writeActiveSessionBackup('user-1', newer, { baseRevision, unsynced })

    const { result } = renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.(unsynced ? initialSnapshot : { ...initialSnapshot, session: newer, sessionRevision: baseRevision }))

    expect(result.current.closureState).toBe('idle')
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('9')
    expect(readActiveSessionBackupRecord('user-1')?.session.exercises[0].sets[0].reps).toBe('9')
    if (unsynced) expect(saveActiveSession.mock.calls[0]?.[1].exercises[0].sets[0].reps).toBe('9')
    else expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it('keeps a set saved before a background tab pressed Finish on its stale version', () => {
    vi.useFakeTimers()
    const { result, unmount } = openEditableSession()
    const newer = structuredClone(editableRemoteSession)
    newer.exercises[0].sets[0].reps = '9'
    writeActiveSessionBackup('user-1', newer, { baseRevision: 'revision-newer', unsynced: false })
    vi.setSystemTime(Date.now() + 1)
    act(() => { result.current.beginClosure('finish') })
    unmount()
    useWorkoutStore.getState().clearWorkout()

    const resumed = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({ ...initialSnapshot, session: newer, sessionRevision: 'revision-newer' }))
    expect(resumed.result.current.closureIntent).toBeNull()
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('9')
    expect(readActiveSessionBackupRecord('user-1')?.session.exercises[0].sets[0].reps).toBe('9')
  })

  it.each(['in review', 'already synced'])('preserves the only copy of an unsent set when the other edit is %s', async other => {
    const { result, unmount } = openEditableSession()
    const second = structuredClone(editableRemoteSession)
    second.exercises[0].sets[0].reps = '9'
    writeActiveSessionBackup('user-1', second, { baseRevision: 'revision-initial', unsynced: true })
    const first = logSet()
    act(() => { result.current.beginClosure('finish') })
    unmount()
    useWorkoutStore.getState().clearWorkout()
    const updated = { session: second, sessionRevision: 'revision-newer' }
    if (other === 'already synced') {
      writeActiveSessionBackup('user-1', second, { baseRevision: updated.sessionRevision, unsynced: false })
    }
    const reopened = renderHook(() => useActiveSession('user-1'))
    if (other === 'in review') {
      expect(useWorkoutStore.getState().displaced?.session.exercises[0].sets[0].reps).toBe('9')
      loadActiveSessionFromServer.mockResolvedValueOnce(initialSnapshot)
      await act(async () => { await reopened.result.current.reloadCurrentSession() })
    }
    act(() => listener.current?.(other === 'in review' ? initialSnapshot : { ...initialSnapshot, ...updated }))
    expect(readWorkoutClosureIntent('user-1')?.session).toEqual(first)
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].done).toBe(true)
    const intent = reopened.result.current.closureIntent!
    await act(async () => { await reopened.result.current.prepareFinishClosure(intent) })
    expect(saveActiveSession).toHaveBeenCalledWith('user-1', first, 'revision-initial')
  })

  it.each(['other draft', 'lost answer'])('keeps the original in-memory edit on return to a pending Finish with %s', async mode => {
    vi.useFakeTimers()
    const { result, unmount } = openEditableSession()
    if (mode === 'other draft') {
      const other = structuredClone(editableRemoteSession)
      other.exercises[0].sets[0].reps = '9'
      writeActiveSessionBackup('user-1', other, { baseRevision: 'revision-initial', unsynced: true })
    } else {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      refuseBackupWrites()
      saveActiveSession.mockRejectedValueOnce(new Error('offline'))
      act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
      await act(async () => { await vi.advanceTimersByTimeAsync(400) })
    }
    const before = readActiveSessionBackupRecord('user-1')
    const lastEdit = logSet()
    act(() => { result.current.beginClosure('finish') })
    unmount()

    function returnThroughToday() {
      const today = renderHook(() => usePassiveActiveSessionSync('user-1'))
      act(() => listener.current?.(initialSnapshot))
      today.unmount()
      const resumed = openEditableSession()
      expect(readActiveSessionBackupRecord('user-1')).toEqual(before)
      expect(resumed.result.current.closureIntent?.session).toEqual(lastEdit)
      return resumed
    }

    returnThroughToday().unmount()
    const { result: resumed } = returnThroughToday()
    await act(async () => { await resumed.current.prepareFinishClosure(resumed.current.closureIntent!) })
    expect(saveActiveSession.mock.calls.at(-1)).toEqual(mode === 'lost answer'
      ? ['user-1', lastEdit, 'revision-initial', ['revision-lost-answer']]
      : ['user-1', lastEdit, 'revision-initial'])
    act(() => resumed.current.confirmClosure())
    if (mode === 'other draft') expect(readActiveSessionBackupRecord('user-1')).toEqual(before)
  })

  it.each(['open', 'legacy reload', 'return from Today with full storage'])('does not authorize an older Finish with a newer revision on %s', async mode => {
    const newer = structuredClone(editableRemoteSession)
    newer.exercises[0].sets[0].reps = '9'
    if (mode === 'return from Today with full storage') {
      const first = openEditableSession()
      act(() => { first.result.current.beginClosure('finish') })
      first.unmount()
      const full = refuseBackupWrites()
      const today = renderHook(() => usePassiveActiveSessionSync('user-1'))
      act(() => listener.current?.({ ...initialSnapshot, session: newer, sessionRevision: 'revision-newer' }))
      expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('9')
      today.unmount()
      full.mockRestore()
    }
    if (mode === 'legacy reload') {
      vi.useFakeTimers()
      writeActiveSessionBackup('user-1', newer, { baseRevision: 'revision-newer', unsynced: false })
      vi.setSystemTime(Date.now() + 1)
      writeWorkoutClosureIntent('user-1', { action: 'finish', session: editableRemoteSession, createdAt: Date.now() })
    }
    const { result } = renderHook(() => useActiveSession('user-1'))
    if (mode === 'open') {
      act(() => listener.current?.(initialSnapshot))
      act(() => { result.current.beginClosure('finish') })
    }
    act(() => listener.current?.({ ...initialSnapshot, session: newer, sessionRevision: 'revision-newer' }))
    saveActiveSession.mockImplementationOnce(async (_user, _session, expected) => {
      if (expected !== 'revision-newer') throw new ActiveSessionConflictError()
      return { sessionRevision: 'overwritten' }
    })

    await act(async () => {
      expect(await result.current.prepareFinishClosure(result.current.closureIntent!)).toEqual({ status: 'failed' })
    })
    if (mode === 'return from Today with full storage') {
      expect(saveActiveSession.mock.calls[0][2]).toBe('revision-initial')
      expect(readActiveSessionBackupRecord('user-1')?.baseRevision).not.toBe('revision-newer')
    }
    expect(result.current.activeSessionSyncStatus).toBe('conflict')
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
  })

  it.each(['finish', 'discard'] as const)('protects another edit while checking a previous %s on the same workout', async action => {
    const intent = { session: editableRemoteSession, createdAt: Date.now(), ...(action === 'finish'
      ? { action, sessionRevision: 'revision-initial' }
      : { action, discardRevision: 'revision-initial' }) }
    writeWorkoutClosureIntent('user-1', intent)
    const newer = structuredClone(editableRemoteSession)
    newer.exercises[0].sets[0].reps = '9'
    writeActiveSessionBackup('user-1', newer, { baseRevision: 'revision-initial', unsynced: true })
    const { result } = openEditableSession()

    expect(useWorkoutStore.getState().displaced?.session.exercises[0].sets[0].reps).toBe('9')
    expect(readActiveSessionBackupRecord('user-1')?.session.exercises[0].sets[0].reps).toBe('9')
    expect(readWorkoutClosureIntent('user-1')).toEqual(intent)
    expect(result.current.closureIntent).toBeNull()
    expect(saveActiveSession).not.toHaveBeenCalled()

    loadActiveSessionFromServer.mockResolvedValueOnce({ session: editableRemoteSession, sessionRevision: 'revision-initial' })
    await act(async () => { expect(await result.current.reloadCurrentSession()).toBe(true) })
    expect(result.current.closureIntent).toEqual(intent)
    expect(useWorkoutStore.getState().displaced).toBeNull()
  })

  it('leaves the local review open when an earlier page finally confirms the discard', () => {
    const { result, unmount } = openEditableSession()
    act(() => { result.current.beginClosure('discard') })
    const confirmed = result.current.confirmClosure
    unmount()
    const newer = structuredClone(editableRemoteSession)
    newer.exercises[0].sets[0].reps = '9'
    writeActiveSessionBackup('user-1', newer, { baseRevision: 'revision-initial', unsynced: true })
    openEditableSession()
    const review = useWorkoutStore.getState().displaced
    expect(review?.session.exercises[0].sets[0].reps).toBe('9')
    act(() => confirmed())
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(useWorkoutStore.getState().displaced).toBe(review)
  })

  it('retires an unsent Finish with its draft when the user has reviewed a closure seen on Today', async () => {
    const { result, unmount } = openEditableSession()
    const logged = logSet()
    act(() => { result.current.beginClosure('finish') })
    unmount()
    const today = renderHook(() => usePassiveActiveSessionSync('user-1'))
    const closed = { ...initialSnapshot, session: null, sessionRevision: null }
    act(() => listener.current?.(closed))
    expect(useWorkoutStore.getState().displaced?.session).toEqual(logged)
    today.unmount()
    const reopened = renderHook(() => useActiveSession('user-1'))
    await act(async () => { expect(await reopened.result.current.reloadCurrentSession()).toBe(true) })
    act(() => listener.current?.(closed))
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(useWorkoutStore.getState().displaced).toBeNull()
    expect(useWorkoutStore.getState().active).toBeNull()
  })

  it('keeps a finish in flight as submitting when the server deletes the session before answering', async () => {
    const { result } = renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    act(() => { result.current.beginClosure('finish') })
    await act(async () => { await result.current.prepareFinishClosure(result.current.closureIntent!) })
    expect(result.current.activeSessionSyncStatus).toBe('idle')

    await act(async () => listener.current?.({ session: null, sessionRevision: null, fromCache: false, hasPendingWrites: false }))

    expect(result.current.closureState).toBe('submitting')
  })

  it.each([
    ['return', 'full'], ['restart', 'full'], ['restart', 'available'],
  ])('keeps the last set after a rejected Discard on %s with %s backup storage', async (entry, storage) => {
    const first = openEditableSession()
    const full = storage === 'full'
    if (full) refuseBackupWrites()
    const logged = logSet()
    await act(async () => {
      await first.result.current.beginDiscardClosure(logged)
      first.result.current.markClosureUnconfirmed()
    })
    first.unmount()
    if (entry === 'restart') useWorkoutStore.getState().clearWorkout()
    const { result } = openEditableSession()
    expect(warnsBeforeUnload()).toBe(false)
    expect(saveActiveSession).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.beginDiscardClosure(result.current.closureIntent!.session)
      await result.current.markClosureError(rejectedClosure)
    })

    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect.soft(warnsBeforeUnload()).toBe(full)
    if (full) expect.soft(result.current.activeSessionSyncStatus).toBe('unsaved')
    else expect.soft(readActiveSessionBackupRecord('user-1')?.unsynced).toBe(true)
    await act(async () => listener.current?.(initialSnapshot))
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].done).toBe(true)
    expect(saveActiveSession).toHaveBeenCalledExactlyOnceWith('user-1', logged, 'revision-initial')
    expect(warnsBeforeUnload()).toBe(false)
  })

  it.each([
    ['finish', 'during'], ['finish', 'before'], ['discard', 'during'],
  ] as const)('retains an undo on %s when a save lands %s the undo and the disk holds the original set', async (action, timing) => {
    const first = openEditableSession()
    refuseBackupWrites()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
    const saved = useWorkoutStore.getState().active!
    if (timing === 'before') await act(async () => { await first.result.current.retryActiveSessionSync() })
    else act(() => { void first.result.current.retryActiveSessionSync() })
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '5'))
    const undo = useWorkoutStore.getState().active!
    await act(async () => {
      if (action === 'discard') await first.result.current.beginDiscardClosure(undo)
      else first.result.current.beginClosure('finish', undo)
    })
    first.unmount()
    useWorkoutStore.getState().clearWorkout()
    const { result } = renderHook(() => useActiveSession('user-1'))
    const latest = { ...initialSnapshot, session: saved, sessionRevision: 'revision-saved' }
    act(() => listener.current?.(latest))
    if (action === 'finish') {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      await act(async () => { await result.current.prepareFinishClosure(result.current.closureIntent!) })
      if (timing === 'during') saveActiveSession.mockRejectedValueOnce(new ActiveSessionConflictError())
    } else {
      await act(async () => { await result.current.markClosureError(rejectedClosure) })
    }

    expect.soft(warnsBeforeUnload()).toBe(true)
    await act(async () => listener.current?.(latest))
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('5')
    const awaitingSave = action === 'finish' && timing === 'during'
    expect(saveActiveSession).toHaveBeenNthCalledWith(2, 'user-1', undo, awaitingSave ? 'revision-initial' : 'revision-saved')
    expect(result.current.activeSessionSyncStatus).toBe(awaitingSave ? 'conflict' : 'idle')
  })

  it('drops a closure the server rejected so the stored request cannot lock the workout again', async () => {
    writeWorkoutClosureIntent('user-1', { action: 'finish', session: editableRemoteSession, createdAt: 1, sessionRevision: 'revision-initial' })
    const { result, unmount } = openEditableSession()
    expect(result.current.closureState).toBe('closure_unconfirmed')

    const rejection = Object.assign(new Error('Invalid set reps.'), { kind: 'definitive', status: 400 })
    await act(async () => { await result.current.markClosureError(rejection as never) })

    expect(result.current.closureState).toBe('closure_rejected')
    expect(result.current.closureIntent).toBeNull()
    expect(readWorkoutClosureIntent('user-1')).toBeNull()

    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    expect(readActiveSessionBackupRecord('user-1')?.unsynced).toBe(true)
    await act(async () => unmount())
    expect(readActiveSessionBackupRecord('user-1')?.session.exercises[0].sets[0].reps).toBe('7')
  })

  it('reports failure without unlocking an unconfirmed empty session', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useActiveSession('user-1'))

    expect(result.current.ready).toBe(false)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000)
    })

    expect(result.current.ready).toBe(false)
    expect(result.current.activeSessionSyncStatus).toBe('failed')
  })

  it('accepts a newer server edit after its local write is acknowledged', async () => {
    vi.useFakeTimers()
    const initialSession: ActiveWorkout = {
      ...remoteSession,
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: '80', reps: '5', done: false }],
      }],
    }
    const { result } = renderHook(() => useActiveSession('user-1'))

    act(() => listener.current?.({
      session: initialSession,
      fromCache: false,
      hasPendingWrites: false,
    }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '6'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(saveActiveSession).toHaveBeenCalledTimes(1)

    act(() => listener.current?.({
      session: {
        ...initialSession,
        exercises: [{
          ...initialSession.exercises[0],
          sets: [{ weight: '80', reps: '6', done: false }],
        }],
      },
      fromCache: false,
      hasPendingWrites: false,
    }))
    act(() => listener.current?.({
      session: {
        ...initialSession,
        exercises: [{
          ...initialSession.exercises[0],
          sets: [{ weight: '80', reps: '7', done: false }],
        }],
      },
      fromCache: false,
      hasPendingWrites: false,
    }))

    expect(result.current.ready).toBe(true)
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('7')
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
  })

  it('keeps the local edit and reports a revision conflict after a stale save is rejected', async () => {
    vi.useFakeTimers()
    saveActiveSession.mockRejectedValueOnce(new ActiveSessionConflictError())
    const { result } = renderHook(() => useActiveSession('user-1'))

    act(() => listener.current?.({
      session: editableRemoteSession,
      sessionRevision: 'revision-initial',
      fromCache: false,
      hasPendingWrites: false,
    }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '6'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })

    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('6')
    expect(result.current.activeSessionSyncStatus).toBe('conflict')
  })

  it.each(['autosave', 'navigation'])('keeps the edit base revision when a newer remote snapshot arrives before %s', async (trigger) => {
    vi.useFakeTimers()
    if (trigger === 'navigation') refuseBackupWrites()
    const { unmount } = openEditableSession()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '6'))
    act(() => listener.current?.({
      session: {
        ...editableRemoteSession,
        exercises: [{
          ...editableRemoteSession.exercises[0],
          sets: [{ weight: '80', reps: '7', done: false }],
        }],
      },
      sessionRevision: 'revision-newer',
      fromCache: false,
      hasPendingWrites: false,
    }))
    if (trigger === 'navigation') await act(async () => unmount())
    else await act(async () => { await vi.advanceTimersByTimeAsync(400) })

    expect(saveActiveSession).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        exercises: [expect.objectContaining({
          sets: [expect.objectContaining({ reps: '6' })],
        })],
      }),
      'revision-initial',
    )
  })

  it('serializes rapid saves and gives the next write the committed revision', async () => {
    vi.useFakeTimers()
    const firstWrite = createDeferred<{ sessionRevision: string }>()
    saveActiveSession
      .mockReturnValueOnce(firstWrite.promise)
      .mockResolvedValueOnce({ sessionRevision: 'revision-third' })
    renderHook(() => useActiveSession('user-1'))

    act(() => listener.current?.({
      session: editableRemoteSession,
      sessionRevision: 'revision-initial',
      fromCache: false,
      hasPendingWrites: false,
    }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '6'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '7'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })

    expect(saveActiveSession).toHaveBeenCalledTimes(1)
    await act(async () => {
      firstWrite.resolve({ sessionRevision: 'revision-second' })
      await firstWrite.promise
      await Promise.resolve()
    })
    expect(saveActiveSession).toHaveBeenNthCalledWith(
      2,
      'user-1',
      expect.objectContaining({
        exercises: [expect.objectContaining({
          sets: [expect.objectContaining({ reps: '7' })],
        })],
      }),
      'revision-second',
    )
  })

  it.each([
    ['cached deletion', null],
    ['cached session', remoteSession],
  ] as const)('keeps the workout page loading after %s until server authority arrives', (
    _case,
    cachedSession,
  ) => {
    const { result } = renderHook(() => useActiveSession('user-1'))

    act(() => listener.current?.({
      session: cachedSession,
      fromCache: true,
      hasPendingWrites: false,
    }))
    expect(result.current.ready).toBe(false)
    expect(useWorkoutStore.getState().active).toBeNull()

    act(() => listener.current?.({
      session: remoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))
    expect(result.current.ready).toBe(true)
    expect(useWorkoutStore.getState().active?.sessionId).toBe('server-session')
  })

  it('keeps authoritative absence idle until the user explicitly starts a session', async () => {
    const claim = createDeferred<{ session: ActiveWorkout; sessionRevision: string }>()
    claimActiveSession.mockReturnValueOnce(claim.promise)
    const { result } = renderHook(() => useActiveSession('user-1'))

    act(() => listener.current?.({
      session: null,
      fromCache: false,
      hasPendingWrites: false,
    }))

    expect(result.current.ready).toBe(true)
    expect(useWorkoutStore.getState().active).toBeNull()
    expect(claimActiveSession).not.toHaveBeenCalled()

    let startPromise!: Promise<void>
    act(() => {
      startPromise = result.current.startNewSession()
    })

    expect(claimActiveSession).toHaveBeenCalledOnce()
    expect(result.current.ready).toBe(false)
    const candidate = claimActiveSession.mock.calls[0][1]
    act(() => listener.current?.({
      session: candidate,
      fromCache: false,
      hasPendingWrites: true,
    }))
    expect(result.current.ready).toBe(false)

    await act(async () => {
      claim.resolve({ session: remoteSession, sessionRevision: 'revision-claimed' })
      await startPromise
    })

    expect(result.current.ready).toBe(true)
    expect(useWorkoutStore.getState().active?.sessionId).toBe('server-session')
  })

  it.each(['still empty', 'confirmed then closed', 'confirmed after return', 'account changed'])(
    'continues a pending start after leaving for Today only while still applicable (%s)', async scenario => {
      const read = createDeferred<void>()
      let created: ActiveWorkout | null = null
      claimActiveSession.mockImplementationOnce(async (_uid, candidate, isCurrent) => {
        await read.promise
        if (isCurrent && !isCurrent()) throw new Error('Superseded')
        created = candidate
        return { session: candidate, sessionRevision: 'from-start' }
      })
      const { result, unmount } = renderHook(() => useActiveSession('user-1'))
      const empty = { session: null, fromCache: false, hasPendingWrites: false }
      act(() => listener.current?.(empty))
      let started!: Promise<void>
      act(() => { started = result.current.startNewSession() })
      const candidate = useWorkoutStore.getState().active!
      unmount()
      const today = renderHook(() => usePassiveActiveSessionSync('user-1'))
      if (scenario === 'confirmed after return') {
        today.unmount()
        renderHook(() => useActiveSession('user-1'))
      } else {
        act(() => listener.current?.({ ...empty, session: candidate, fromCache: true }))
        act(() => listener.current?.({ ...empty, session: candidate, hasPendingWrites: true }))
        act(() => listener.current?.(empty))
      }
      if (scenario === 'confirmed then closed' || scenario === 'confirmed after return') {
        act(() => listener.current?.({ ...empty, session: structuredClone(candidate), sessionRevision: 'confirmed' }))
        act(() => listener.current?.(empty))
      }
      if (scenario === 'account changed') act(() => useAuthStore.getState().setUser({ uid: 'user-2' } as User))
      await act(async () => { read.resolve(); await started })

      expect(created).toBe(scenario === 'still empty' ? candidate : null)
      expect(useWorkoutStore.getState().active).toBeNull()
      if (created) {
        act(() => listener.current?.({ ...empty, session: created, sessionRevision: 'from-start' }))
        expect(useWorkoutStore.getState().active?.sessionId).toBe(candidate.sessionId)
      }
    },
  )

  it.each(['before save', 'after save', 'failed claim', 'other device closed', 'other session won'] as const)(
    'keeps the session observed before a delayed claim response (%s)', async scenario => {
      vi.useFakeTimers()
      const claim = createDeferred<{ session: ActiveWorkout; sessionRevision: string }>()
      claimActiveSession.mockReturnValueOnce(claim.promise)
      const { result } = renderHook(() => useActiveSession('user-1'))
      const empty = { session: null, fromCache: false, hasPendingWrites: false }
      act(() => listener.current?.(empty))
      let started!: Promise<void>
      act(() => { started = result.current.startNewSession() })
      const candidate = claimActiveSession.mock.calls[0][1]
      const session = scenario === 'other session won' ? remoteSession : candidate
      act(() => listener.current?.({ ...empty, session, sessionRevision: 'confirmed' }))
      expect(result.current.ready).toBe(true)
      if (scenario === 'other device closed') act(() => listener.current?.(empty))
      else act(() => useWorkoutStore.getState().addExercise('bench-press', 'Bench Press', 'global'))
      if (scenario === 'after save') await act(async () => vi.advanceTimersByTimeAsync(400))

      await act(async () => {
        if (scenario === 'failed claim') claim.reject(new Error('Lost response'))
        else claim.resolve({ session: candidate, sessionRevision: 'confirmed' })
        await started
      })

      if (scenario === 'other device closed') {
        expect(useWorkoutStore.getState().active).toBeNull()
        expect(readActiveSessionBackupRecord('user-1')).toBeNull()
        return
      }
      const current = useWorkoutStore.getState().active
      expect(current?.sessionId).toBe(session.sessionId)
      expect(current?.exercises[0]?.name).toBe('Bench Press')
      if (scenario === 'after save') act(() => useWorkoutStore.getState().addSet(0))
      await act(async () => vi.advanceTimersByTimeAsync(400))
      expect(saveActiveSession.mock.calls.at(-1)?.[2]).toBe(scenario === 'after save' ? 'revision-saved' : 'confirmed')
      expect(readActiveSessionBackupRecord('user-1')?.session.exercises[0]?.name).toBe('Bench Press')
    },
  )

  it('reloads the authoritative session directly instead of trusting the local cache', async () => {
    const staleLocalSession = { ...remoteSession, sessionId: 'stale-local-session' }
    const authoritativeSession = { ...remoteSession, sessionId: 'authoritative-session' }
    useWorkoutStore.getState().hydrateFromDoc(staleLocalSession)
    loadActiveSessionFromServer.mockResolvedValueOnce({
      session: authoritativeSession,
      sessionRevision: 'revision-authoritative',
    })
    const { result } = renderHook(() => useActiveSession('user-1'))

    await act(async () => {
      await result.current.reloadCurrentSession()
    })

    expect(loadActiveSessionFromServer).toHaveBeenCalledWith('user-1')
    expect(result.current.ready).toBe(true)
    expect(useWorkoutStore.getState().active?.sessionId).toBe('authoritative-session')
  })

  it('automatically reconciles a server session mismatch', async () => {
    const staleLocalSession = { ...remoteSession, sessionId: 'stale-local-session' }
    const authoritativeSession = { ...remoteSession, sessionId: 'authoritative-session' }
    useWorkoutStore.getState().hydrateFromDoc(staleLocalSession)
    loadActiveSessionFromServer.mockResolvedValueOnce({
      session: authoritativeSession,
      sessionRevision: 'revision-authoritative',
    })
    const { result } = renderHook(() => useActiveSession('user-1'))

    await act(async () => {
      await result.current.markClosureError(Object.assign(new Error('mismatch'), {
        kind: 'definitive',
        code: 'session_mismatch',
        status: 409,
      }) as never)
    })

    expect(loadActiveSessionFromServer).toHaveBeenCalledWith('user-1')
    expect(result.current.closureState).toBe('idle')
    expect(useWorkoutStore.getState().active?.sessionId).toBe('authoritative-session')
  })

  it.each(['initial', 'in flight'])('retries Discard with the confirmed revision of a save (%s) and accepts subsequent edits after refusal', async phase => {
    const first = openEditableSession()
    refuseBackupWrites()
    let current = useWorkoutStore.getState().active!
    if (phase === 'in flight') {
      current = logSet()
      act(() => { void first.result.current.retryActiveSessionSync() })
    }
    await act(async () => {
      await first.result.current.beginDiscardClosure(current)
      first.result.current.markClosureUnconfirmed()
    })
    let result = first.result
    if (phase === 'in flight') {
      first.unmount()
      useWorkoutStore.getState().clearWorkout()
      result = renderHook(() => useActiveSession('user-1')).result
    }
    const newer = { ...initialSnapshot, session: { ...current, label: 'New on Android' }, sessionRevision: 'newer' }
    act(() => listener.current?.(newer))
    await act(async () => {
      await result.current.beginDiscardClosure(result.current.closureIntent!.session)
      expect(readWorkoutClosureIntent('user-1')).toMatchObject({
        action: 'discard', discardRevision: phase === 'initial' ? 'revision-initial' : 'revision-saved',
      })
      await result.current.markClosureError(rejectedClosure)
    })

    expect.soft(warnsBeforeUnload()).toBe(false)
    await act(async () => listener.current?.(newer))
    expect(useWorkoutStore.getState().active?.label).toBe('New on Android')
    expect(saveActiveSession).toHaveBeenCalledTimes(phase === 'initial' ? 0 : 1)
  })

  it.each([
    ['available', 'saved'], ['full', 'saved'],
    ['available', 'closed'], ['full', 'closed'],
    ['available', 'replaced'], ['full', 'replaced'],
  ])('keeps unsent edits when leaving before the first Discard request (%s backup, %s)', async (storage, outcome) => {
    const first = openEditableSession()
    if (storage === 'full') refuseBackupWrites()
    const saved = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(saved.promise)
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
    const submitted = useWorkoutStore.getState().active!
    await act(async () => { void first.result.current.retryActiveSessionSync() })
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    const edited = useWorkoutStore.getState().active!
    let discard!: ReturnType<typeof first.result.current.beginDiscardClosure>
    act(() => { discard = first.result.current.beginDiscardClosure(edited) })
    expect.soft(warnsBeforeUnload()).toBe(storage === 'full')
    const remote = outcome === 'saved' ? { session: submitted, sessionRevision: 'mine' }
      : outcome === 'closed' ? { session: null, sessionRevision: null }
        : { session: { ...editableRemoteSession, sessionId: 'other' }, sessionRevision: 'other' }
    if (outcome !== 'saved') act(() => listener.current?.({ ...initialSnapshot, ...remote }))
    first.unmount()
    await act(async () => {
      if (outcome === 'saved') saved.resolve({ sessionRevision: 'mine' })
      else saved.reject(new ActiveSessionConflictError())
      expect(await discard).toBeNull()
    })

    if (outcome !== 'saved' && storage === 'available') useWorkoutStore.getState().clearWorkout()
    const { result } = renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({ ...initialSnapshot, ...remote }))
    expect(result.current.closureState).toBe('idle')
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    if (outcome !== 'saved') {
      expect(useWorkoutStore.getState().displaced).toMatchObject({ session: edited, reason: outcome })
      expect(warnsBeforeUnload()).toBe(storage === 'full')
      expect(saveActiveSession).toHaveBeenCalledTimes(1)
      return
    }
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('9')
    expect(saveActiveSession).toHaveBeenNthCalledWith(2, 'user-1', edited, 'mine')
  })

  it.each([
    ['available', 'changed'], ['full', 'changed'],
    ['available', 'closed'], ['full', 'closed'],
    ['available', 'replaced'], ['full', 'replaced'],
  ])('keeps unsynced sets if Discard loses a race (%s backup, %s)', async (storage, outcome) => {
    const { result, unmount } = openEditableSession()
    if (storage === 'full') refuseBackupWrites()
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    const edited = useWorkoutStore.getState().active!
    await act(async () => { await result.current.beginDiscardClosure(edited) })
    const newer = outcome === 'closed' ? { session: null, sessionRevision: null } : {
      session: { ...editableRemoteSession, label: 'New on Android', sessionId: outcome === 'changed' ? edited.sessionId : 'other' },
      sessionRevision: 'newer',
    }
    if (outcome !== 'changed') act(() => listener.current?.({ ...initialSnapshot, ...newer }))
    expect.soft(useWorkoutStore.getState().displaced).toBeNull()
    expect.soft(result.current.closureState).toBe('submitting')
    loadActiveSessionFromServer.mockResolvedValue(newer)
    const code = outcome === 'closed' ? 'closure_conflict' : outcome === 'replaced' ? 'session_mismatch' : 'active_session_changed'
    await act(async () => {
      await result.current.markClosureError(Object.assign(new Error('changed'), {
        kind: 'definitive' as const, code, status: 409,
      }))
    })

    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(useWorkoutStore.getState().displaced).toMatchObject({ session: edited, reason: outcome })
    expect(warnsBeforeUnload()).toBe(storage === 'full')
    unmount()
    if (storage === 'available') useWorkoutStore.getState().clearWorkout()
    const resumed = openEditableSession()
    expect(useWorkoutStore.getState().displaced?.session).toEqual(edited)
    expect(saveActiveSession).not.toHaveBeenCalled()
    await act(async () => { await resumed.result.current.reloadCurrentSession() })
    expect(useWorkoutStore.getState().active?.label).toBe(newer.session?.label)
    expect(useWorkoutStore.getState().displaced).toBeNull()
    expect(warnsBeforeUnload()).toBe(false)
  })

  it.each(['server rejection', 'earlier save'])('shows a closed draft after %s resolves a pending Discard', async cause => {
    const { result } = openEditableSession()
    const saved = createDeferred<{ sessionRevision: string }>()
    if (cause === 'earlier save') {
      saveActiveSession.mockReturnValueOnce(saved.promise)
      act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '8'))
      await act(async () => { void result.current.retryActiveSessionSync() })
    }
    const edited = logSet()
    let discard!: ReturnType<typeof result.current.beginDiscardClosure>
    act(() => { discard = result.current.beginDiscardClosure(edited) })
    act(() => listener.current?.({ ...initialSnapshot, session: null, sessionRevision: null }))
    await act(async () => {
      if (cause === 'earlier save') {
        saved.reject(new ActiveSessionConflictError())
        expect.soft(await discard).toBeNull()
      } else {
        expect(await discard).toBeTruthy()
        await result.current.markClosureError(rejectedClosure)
      }
    })
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(useWorkoutStore.getState().displaced).toMatchObject({ session: edited, reason: 'closed' })
  })

  it.each(['closed', 'replaced'])('honors a successful Discard after the listener reported the workout %s', async outcome => {
    const { result } = openEditableSession()
    const edited = logSet()
    await act(async () => { await result.current.beginDiscardClosure(edited) })
    const session = outcome === 'closed' ? null : { ...editableRemoteSession, sessionId: 'other' }
    act(() => listener.current?.({ ...initialSnapshot, session, sessionRevision: session && 'other-base' }))
    expect.soft(result.current.closureState).toBe('submitting')
    expect(useWorkoutStore.getState().displaced).toBeNull()
    act(() => result.current.confirmClosure())
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(useWorkoutStore.getState().active?.sessionId ?? null).toBe(session?.sessionId ?? null)
    expect(readActiveSessionBackupRecord('user-1')?.session.sessionId ?? null).toBe(session?.sessionId ?? null)
    expect(useWorkoutStore.getState().displaced).toBeNull()
    expect(saveActiveSession).not.toHaveBeenCalled()
    if (session) {
      const firstSet = logSet()
      await act(async () => { await result.current.retryActiveSessionSync() })
      expect(saveActiveSession).toHaveBeenCalledExactlyOnceWith('user-1', firstSet, 'other-base')
    }
  })

  it('reloads the authoritative session and clears a stale closure after a revision conflict', async () => {
    const staleLocalSession = { ...remoteSession, sessionId: 'stale-local-session' }
    const authoritativeSession = { ...remoteSession, sessionId: 'authoritative-session' }
    useWorkoutStore.getState().hydrateFromDoc(staleLocalSession)
    loadActiveSessionFromServer.mockResolvedValueOnce({
      session: authoritativeSession,
      sessionRevision: 'revision-authoritative',
    })
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => { result.current.beginClosure('finish', staleLocalSession) })

    let failure: Awaited<ReturnType<typeof result.current.markClosureError>>
    await act(async () => {
      failure = await result.current.markClosureError(Object.assign(new Error('changed'), {
        kind: 'definitive',
        code: 'active_session_changed',
        status: 409,
      }) as never)
    })

    expect(failure!).toBe('active_session_changed')
    expect(loadActiveSessionFromServer).toHaveBeenCalledWith('user-1')
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(result.current.closureIntent).toBeNull()
    expect(result.current.closureState).toBe('idle')
    expect(useWorkoutStore.getState().active?.sessionId).toBe('authoritative-session')
  })

  it('keeps a revision conflict locked through reload failures until authority is restored', async () => {
    const firstReloadError = new Error('offline during conflict reload')
    const retryReloadError = new Error('offline during conflict retry')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const staleLocalSession = { ...remoteSession, sessionId: 'stale-local-session' }
    const authoritativeSession = {
      ...staleLocalSession,
      label: 'Authoritative session',
    }
    useWorkoutStore.getState().hydrateFromDoc(staleLocalSession)
    loadActiveSessionFromServer
      .mockRejectedValueOnce(firstReloadError)
      .mockRejectedValueOnce(retryReloadError)
      .mockResolvedValueOnce({
        session: authoritativeSession,
        sessionRevision: 'revision-authoritative',
      })
    const { result } = renderHook(() => useActiveSession('user-1'))
    let intent: WorkoutClosureIntent | null = null
    act(() => { intent = result.current.beginClosure('finish', staleLocalSession) })

    let failure: Awaited<ReturnType<typeof result.current.markClosureError>>
    await act(async () => {
      failure = await result.current.markClosureError(Object.assign(new Error('changed'), {
        kind: 'definitive',
        code: 'active_session_changed',
        status: 409,
      }) as never)
    })

    expect(failure!).toBeNull()
    expect(result.current.ready).toBe(true)
    expect(result.current.closureIntent).toEqual(intent)
    expect(readWorkoutClosureIntent('user-1')).toEqual(intent)
    expect(result.current.closureState).toBe('active_session_changed')
    expect(result.current.activeSessionSyncStatus).toBe('failed')
    expect(useWorkoutStore.getState().active).toEqual(staleLocalSession)
    expect(consoleError).toHaveBeenCalledWith('[active session reload error]', firstReloadError)

    await act(async () => {
      await result.current.reloadCurrentSession()
    })
    expect(result.current.closureIntent).toEqual(intent)
    expect(result.current.closureState).toBe('active_session_changed')
    expect(result.current.activeSessionSyncStatus).toBe('failed')
    expect(useWorkoutStore.getState().active).toEqual(staleLocalSession)
    expect(consoleError).toHaveBeenCalledWith('[active session reload error]', retryReloadError)

    await act(async () => {
      await result.current.reloadCurrentSession()
    })

    expect(result.current.closureIntent).toBeNull()
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(result.current.closureState).toBe('idle')
    expect(result.current.activeSessionSyncStatus).toBe('idle')
    expect(useWorkoutStore.getState().active).toEqual(authoritativeSession)
    expect(saveActiveSession).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('automatically clears a stale closure intent when another device has an active session', () => {
    writeWorkoutClosureIntent('user-1', {
      action: 'discard',
      session: { ...remoteSession, sessionId: 'closed-on-this-device' },
      createdAt: Date.now(),
    })
    const { result } = renderHook(() => useActiveSession('user-1'))
    const authoritativeSession = { ...remoteSession, sessionId: 'active-on-another-device' }

    act(() => listener.current?.({
      session: authoritativeSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    expect(result.current.closureState).toBe('idle')
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(useWorkoutStore.getState().active?.sessionId).toBe('active-on-another-device')
  })

  it('persists the frozen closure snapshot and returns its revision', async () => {
    saveActiveSession.mockResolvedValueOnce({ sessionRevision: 'revision-finish' })
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => useWorkoutStore.getState().hydrateFromDoc(remoteSession))
    let intent: WorkoutClosureIntent | null = null
    act(() => { intent = result.current.beginClosure('finish', remoteSession) })

    let outcome!: Awaited<ReturnType<typeof result.current.prepareFinishClosure>>
    await act(async () => {
      outcome = await result.current.prepareFinishClosure(intent!)
    })
    expect(outcome).toEqual({
      status: 'ready',
      sessionRevision: 'revision-finish',
    })
    expect(saveActiveSession).toHaveBeenCalledWith('user-1', intent!.session, null)
    expect(result.current.closureIntent).toEqual({
      ...intent!,
      sessionRevision: 'revision-finish',
    })
    expect(readWorkoutClosureIntent('user-1')).toEqual({
      ...intent!,
      sessionRevision: 'revision-finish',
    })
  })

  it('unlocks an unsent finish and exposes sync retry when snapshot persistence fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession.mockRejectedValueOnce(new Error('offline'))
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => useWorkoutStore.getState().hydrateFromDoc(remoteSession))
    let intent: WorkoutClosureIntent | null = null
    act(() => { intent = result.current.beginClosure('finish', remoteSession) })

    let outcome!: Awaited<ReturnType<typeof result.current.prepareFinishClosure>>
    await act(async () => {
      outcome = await result.current.prepareFinishClosure(intent!)
    })
    expect(outcome).toEqual({ status: 'failed' })
    expect(result.current.closureState).toBe('idle')
    expect(result.current.closureIntent).toBeNull()
    expect(result.current.activeSessionSyncStatus).toBe('failed')
    expect(useWorkoutStore.getState().active?.sessionId).toBe(remoteSession.sessionId)
    consoleError.mockRestore()
  })

  it.each(['available', 'full'])('refuses an offline finish immediately with %s backup storage', async storage => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { result } = openEditableSession()
    const full = storage === 'full'
    if (full) refuseBackupWrites()
    logSet()
    act(() => { result.current.beginClosure('finish') })
    expect(warnsBeforeUnload()).toBe(false)
    await act(async () => { await result.current.prepareFinishClosure(result.current.closureIntent!) })

    expect(saveActiveSession).not.toHaveBeenCalled()
    expect(result.current.closureState).toBe('idle')
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(result.current.activeSessionSyncStatus).toBe(full ? 'unsaved' : 'failed')
    expect(warnsBeforeUnload()).toBe(full)
  })

  it('protects another session’s backup while reviewing an earlier Discard with unsent sets', async () => {
    const { result, unmount } = openEditableSession()
    const logged = logSet()
    await act(async () => { await result.current.beginDiscardClosure(logged) })
    unmount()
    useWorkoutStore.getState().clearWorkout()
    const newer = { ...editableRemoteSession, sessionId: 'session-two' }
    const backup = writeActiveSessionBackup('user-1', newer, { baseRevision: 'later', unsynced: false })
    const resumed = renderHook(() => useActiveSession('user-1'))

    expect(resumed.result.current.closureIntent?.action).toBe('discard')
    expect(readActiveSessionBackupRecord('user-1')).toEqual(backup)
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it('distinguishes a late confirmation from an unsaved Finish when the session was then closed elsewhere', async () => {
    const first = openEditableSession()
    const logged = logSet()
    const saved = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(saved.promise)
    let submit!: ReturnType<typeof first.result.current.prepareFinishClosure>
    await act(async () => {
      const intent = first.result.current.beginClosure('finish', logged)!
      submit = first.result.current.prepareFinishClosure(intent)
    })
    first.unmount()
    await act(async () => {
      saved.resolve({ sessionRevision: 'mine' })
      expect(await submit).toEqual({ status: 'failed' })
    })
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({
      baseRevision: 'mine', unsynced: false, session: logged,
    })

    useWorkoutStore.getState().clearWorkout()
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({ ...initialSnapshot, session: null, sessionRevision: null }))
    expect(useWorkoutStore.getState().displaced).toBeNull()
    expect(result.current.closureState).toBe('closure_unconfirmed')
    expect(result.current.closureIntent?.action).toBe('finish')
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
  })

  it('ignores a finish preparation completed after a newer closure supersedes it', async () => {
    const preparation = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(preparation.promise)
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => useWorkoutStore.getState().hydrateFromDoc(remoteSession))
    let finishIntent: WorkoutClosureIntent | null = null
    act(() => { finishIntent = result.current.beginClosure('finish', remoteSession) })

    let preparePromise!: ReturnType<typeof result.current.prepareFinishClosure>
    act(() => { preparePromise = result.current.prepareFinishClosure(finishIntent!) })

    let newerIntent: WorkoutClosureIntent | null = null
    act(() => { newerIntent = result.current.beginClosure('discard', remoteSession) })
    let outcome!: Awaited<typeof preparePromise>
    await act(async () => {
      preparation.resolve({ sessionRevision: 'superseded-revision' })
      outcome = await preparePromise
    })

    expect(outcome).toEqual({ status: 'failed' })
    expect(result.current.closureIntent).toEqual(newerIntent)
    expect(readWorkoutClosureIntent('user-1')).toEqual(newerIntent)
    expect(result.current.closureState).toBe('submitting')
  })

  it('does not resurrect the first session after a later replacement is also confirmed closed', async () => {
    useWorkoutStore.getState().hydrateFromDoc(remoteSession)
    const { result } = renderHook(() => useActiveSession('user-1'))

    act(() => {
      result.current.beginClosure('discard', remoteSession)
      result.current.confirmClosure()
      useWorkoutStore.getState().startWorkout()
    })
    const secondSession = useWorkoutStore.getState().active
    expect(secondSession).not.toBeNull()
    act(() => {
      result.current.beginClosure('discard', secondSession)
      result.current.confirmClosure()
    })
    expect(useWorkoutStore.getState().active).toBeNull()

    act(() => listener.current?.({
      session: remoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'))
      await Promise.resolve()
    })

    expect(useWorkoutStore.getState().active).toBeNull()
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it.each([
    ['response', false], ['deletion', false], ['snapshot', false],
    ['response', true], ['deletion', true], ['snapshot', true],
  ] as const)('protects another tab’s unsynced edits from a delayed %s (same session: %s)', (event, sameSession) => {
    const { result } = renderHook(() => useActiveSession('user-1'))
    const server = { session: remoteSession, sessionRevision: 'old', fromCache: false, hasPendingWrites: false }
    act(() => listener.current?.(server))
    if (event === 'response') act(() => { result.current.beginClosure('discard', remoteSession) })
    const sessionId = sameSession ? remoteSession.sessionId : 'new-session'
    const newer = { ...editableRemoteSession, sessionId, label: 'Unsynced in tab B' }
    const saved = writeActiveSessionBackup('user-1', newer, { baseRevision: 'revision-b', unsynced: true })
    act(() => {
      if (event === 'response') result.current.confirmClosure()
      else listener.current?.(event === 'deletion' ? { ...server, session: null, sessionRevision: null } : server)
    })

    expect(readActiveSessionBackupRecord('user-1')).toEqual(saved)
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it('keeps and persists a newer replacement when the closed session snapshot arrives late', async () => {
    useWorkoutStore.getState().hydrateFromDoc(remoteSession)
    const { result } = renderHook(() => useActiveSession('user-1'))

    act(() => {
      result.current.beginClosure('discard', remoteSession)
      result.current.confirmClosure()
      useWorkoutStore.getState().startWorkout()
    })
    const replacement = useWorkoutStore.getState().active
    expect(replacement?.sessionId).not.toBe(remoteSession.sessionId)

    act(() => listener.current?.({
      session: remoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'))
      await Promise.resolve()
    })

    expect(useWorkoutStore.getState().active?.sessionId).toBe(replacement?.sessionId)
    expect(saveActiveSession).toHaveBeenCalledTimes(1)
    expect(saveActiveSession).toHaveBeenCalledWith('user-1', replacement, null)
  })

  it('starts a confirmed stale-session replacement from the deleted remote revision', async () => {
    let replacement: ActiveWorkout | null = null
    discardStaleSessionLifecycle.mockImplementationOnce(async (dependencies: {
      clearConfirmed(): void
      startReplacement(): ActiveWorkout | null
      persistReplacement(workout: ActiveWorkout): Promise<void>
    }) => {
      dependencies.clearConfirmed()
      replacement = dependencies.startReplacement()
      if (replacement) await dependencies.persistReplacement(replacement)
      return { status: 'discarded' as const, replacement }
    })
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      sessionRevision: 'revision-stale',
      fromCache: false,
      hasPendingWrites: false,
    }))

    await act(async () => {
      await result.current.discardStaleSession()
    })

    expect(replacement).not.toBeNull()
    expect(saveActiveSession).toHaveBeenCalledWith('user-1', replacement, null)
  })

  it('keeps a stale-session replacement when the confirmed deletion snapshot arrives late', async () => {
    let replacement: ActiveWorkout | null = null
    discardStaleSessionLifecycle.mockImplementationOnce(async (dependencies: {
      clearConfirmed(): void
      startReplacement(): ActiveWorkout | null
      persistReplacement(workout: ActiveWorkout): Promise<void>
    }) => {
      dependencies.clearConfirmed()
      replacement = dependencies.startReplacement()
      listener.current?.({
        session: null,
        sessionRevision: null,
        fromCache: false,
        hasPendingWrites: false,
      })
      if (replacement) await dependencies.persistReplacement(replacement)
      return { status: 'discarded' as const, replacement }
    })
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      sessionRevision: 'revision-stale',
      fromCache: false,
      hasPendingWrites: false,
    }))

    await act(async () => {
      await result.current.discardStaleSession()
    })

    expect(replacement).not.toBeNull()
    const createdReplacement = replacement as ActiveWorkout | null
    expect(useWorkoutStore.getState().active?.sessionId).toBe(createdReplacement?.sessionId)

    act(() => listener.current?.({
      session: createdReplacement,
      sessionRevision: 'revision-replacement',
      fromCache: false,
      hasPendingWrites: false,
    }))
    act(() => listener.current?.({
      session: null,
      sessionRevision: null,
      fromCache: false,
      hasPendingWrites: false,
    }))

    expect(useWorkoutStore.getState().active).toBeNull()
  })

  it.each(['before', 'during', 'not yet'])('keeps the new revision when the old deletion is reported at different times around Discard (%s)', async timing => {
    const deleted = { ...initialSnapshot, session: null, sessionRevision: null }
    let replacement: ActiveWorkout | null = null
    saveActiveSession.mockResolvedValueOnce({ sessionRevision: 'revision-replacement' })
    discardStaleSessionLifecycle.mockImplementationOnce(async (dependencies: {
      clearConfirmed(): void
      startReplacement(): ActiveWorkout | null
      persistReplacement(workout: ActiveWorkout): Promise<void>
    }) => {
      dependencies.clearConfirmed()
      replacement = dependencies.startReplacement()
      if (replacement) await dependencies.persistReplacement(replacement)
      if (timing === 'before') listener.current?.(deleted)
      return { status: 'discarded' as const, replacement }
    })
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      sessionRevision: 'revision-stale',
      fromCache: false,
      hasPendingWrites: false,
    }))

    await act(async () => {
      await result.current.discardStaleSession()
    })
    const update = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockReturnValueOnce(update.promise)
    act(() => useWorkoutStore.getState().setLabel('Replacement'))
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'))
      await Promise.resolve()
    })

    expect(replacement).not.toBeNull()
    expect(useWorkoutStore.getState().active?.sessionId).toBe((replacement as ActiveWorkout | null)?.sessionId)
    expect(saveActiveSession).toHaveBeenNthCalledWith(
      2,
      'user-1',
      expect.objectContaining({ label: 'Replacement' }),
      'revision-replacement',
    )

    let prepared!: ReturnType<typeof result.current.beginDiscardClosure>
    act(() => { prepared = result.current.beginDiscardClosure(useWorkoutStore.getState().active!) })
    if (timing === 'during') act(() => listener.current?.(deleted))
    await act(async () => {
      update.resolve({ sessionRevision: 'updated' })
      expect(await prepared).toMatchObject({ action: 'discard', discardRevision: 'updated' })
    })
    expect(useWorkoutStore.getState().active?.label).toBe('Replacement')
    expect(useWorkoutStore.getState().displaced).toBeNull()
  })

  it('ignores a late failed write for the first of two confirmed closed sessions', async () => {
    const closedWrite = createDeferred<{ sessionRevision: string }>()
    const saveError = new Error('permission-denied')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession.mockImplementationOnce(() => closedWrite.promise)
    writeActiveSessionBackup('user-1', remoteSession, { baseRevision: null, unsynced: true })
    const { result } = renderHook(() => useActiveSession('user-1'))

    await act(async () => {
      window.dispatchEvent(new Event('pagehide'))
      await Promise.resolve()
    })
    expect(saveActiveSession).toHaveBeenCalledWith('user-1', remoteSession, null)

    act(() => {
      result.current.beginClosure('discard', remoteSession)
      result.current.confirmClosure()
      useWorkoutStore.getState().startWorkout()
    })
    const secondSession = useWorkoutStore.getState().active
    expect(secondSession).not.toBeNull()
    act(() => {
      result.current.beginClosure('discard', secondSession)
      result.current.confirmClosure()
    })

    await act(async () => {
      closedWrite.reject(saveError)
      await closedWrite.promise.catch(() => undefined)
      await Promise.resolve()
    })

    expect(useWorkoutStore.getState().active).toBeNull()
    expect(result.current.activeSessionSyncStatus).toBe('idle')
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('does not let a late successful first-session write hide a failure after two closures', async () => {
    const closedWrite = createDeferred<{ sessionRevision: string }>()
    const replacementWrite = createDeferred<{ sessionRevision: string }>()
    const replacementError = new Error('replacement write failed')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession
      .mockImplementationOnce(() => closedWrite.promise)
      .mockImplementationOnce(() => replacementWrite.promise)
    writeActiveSessionBackup('user-1', remoteSession, { baseRevision: null, unsynced: true })
    const { result } = renderHook(() => useActiveSession('user-1'))

    await act(async () => {
      window.dispatchEvent(new Event('pagehide'))
      await Promise.resolve()
    })
    act(() => {
      result.current.beginClosure('discard', remoteSession)
      result.current.confirmClosure()
      useWorkoutStore.getState().startWorkout()
    })
    const secondSession = useWorkoutStore.getState().active
    expect(secondSession).not.toBeNull()
    act(() => {
      result.current.beginClosure('discard', secondSession)
      result.current.confirmClosure()
      useWorkoutStore.getState().startWorkout()
      window.dispatchEvent(new Event('pagehide'))
    })
    const replacement = useWorkoutStore.getState().active
    expect(replacement?.sessionId).not.toBe(remoteSession.sessionId)
    await act(async () => {
      closedWrite.resolve({ sessionRevision: 'revision-closed' })
      await closedWrite.promise
      await Promise.resolve()
    })
    expect(saveActiveSession).toHaveBeenNthCalledWith(2, 'user-1', replacement, null)

    await act(async () => {
      replacementWrite.reject(replacementError)
      await replacementWrite.promise.catch(() => undefined)
      await Promise.resolve()
    })

    expect(useWorkoutStore.getState().active?.sessionId).toBe(replacement?.sessionId)
    expect(result.current.activeSessionSyncStatus).toBe('failed')
    expect(consoleError).toHaveBeenCalledWith('[active session save error]', replacementError)
    expect(consoleError).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })

  it('resets confirmed closure identities when the active user changes', () => {
    useWorkoutStore.getState().hydrateFromDoc(remoteSession)
    const { result, rerender } = renderHook(
      ({ uid }: { uid: string }) => useActiveSession(uid),
      { initialProps: { uid: 'user-1' } },
    )

    act(() => {
      result.current.beginClosure('discard', remoteSession)
      result.current.confirmClosure()
    })
    expect(useWorkoutStore.getState().active).toBeNull()

    rerender({ uid: 'user-2' })
    act(() => listener.current?.({
      session: remoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    expect(useWorkoutStore.getState().active?.sessionId).toBe(remoteSession.sessionId)
  })

  it('ignores a late retry rejection after that session is confirmed closed', async () => {
    const retryWrite = createDeferred<{ sessionRevision: string }>()
    const retryError = new Error('closed retry failed')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession.mockImplementationOnce(() => retryWrite.promise)
    useWorkoutStore.getState().hydrateFromDoc(remoteSession)
    const { result } = renderHook(() => useActiveSession('user-1'))

    let retryPromise!: Promise<void>
    await act(async () => {
      retryPromise = result.current.retryActiveSessionSync()
      await Promise.resolve()
    })
    expect(result.current.activeSessionSyncStatus).toBe('retrying')
    act(() => {
      result.current.beginClosure('discard', remoteSession)
      result.current.confirmClosure()
    })

    await act(async () => {
      retryWrite.reject(retryError)
      await retryPromise
    })

    expect(useWorkoutStore.getState().active).toBeNull()
    expect(result.current.activeSessionSyncStatus).toBe('retrying')
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('does not let a late successful closed-session retry hide a replacement retry failure', async () => {
    const closedRetry = createDeferred<{ sessionRevision: string }>()
    const replacementRetry = createDeferred<{ sessionRevision: string }>()
    const replacementError = new Error('replacement retry failed')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession
      .mockImplementationOnce(() => closedRetry.promise)
      .mockImplementationOnce(() => replacementRetry.promise)
    useWorkoutStore.getState().hydrateFromDoc(remoteSession)
    const { result } = renderHook(() => useActiveSession('user-1'))

    let closedRetryPromise!: Promise<void>
    await act(async () => {
      closedRetryPromise = result.current.retryActiveSessionSync()
      await Promise.resolve()
    })
    act(() => {
      result.current.beginClosure('discard', remoteSession)
      result.current.confirmClosure()
      useWorkoutStore.getState().startWorkout()
    })
    const replacement = useWorkoutStore.getState().active
    expect(replacement).not.toBeNull()

    let replacementRetryPromise!: Promise<void>
    act(() => {
      replacementRetryPromise = result.current.retryActiveSessionSync()
    })
    await act(async () => {
      closedRetry.resolve({ sessionRevision: 'revision-closed' })
      await closedRetryPromise
    })
    await act(async () => {
      replacementRetry.reject(replacementError)
      await replacementRetryPromise
    })

    expect(useWorkoutStore.getState().active?.sessionId).toBe(replacement?.sessionId)
    expect(result.current.activeSessionSyncStatus).toBe('failed')
    expect(consoleError).toHaveBeenCalledWith('[active session retry error]', replacementError)
    expect(consoleError).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })

  it('ignores a late write rejection from the previous user lifecycle', async () => {
    const oldUserWrite = createDeferred<{ sessionRevision: string }>()
    const oldUserError = new Error('old user write failed')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession.mockImplementationOnce(() => oldUserWrite.promise)
    writeActiveSessionBackup('user-1', remoteSession, { baseRevision: null, unsynced: true })
    const { result, rerender } = renderHook(
      ({ uid }: { uid: string }) => useActiveSession(uid),
      { initialProps: { uid: 'user-1' } },
    )

    await act(async () => {
      window.dispatchEvent(new Event('pagehide'))
      await Promise.resolve()
    })
    act(() => {
      result.current.beginClosure('discard', remoteSession)
      result.current.confirmClosure()
    })
    rerender({ uid: 'user-2' })

    await act(async () => {
      oldUserWrite.reject(oldUserError)
      await oldUserWrite.promise.catch(() => undefined)
      await Promise.resolve()
    })

    expect(result.current.activeSessionSyncStatus).toBe('idle')
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('does not let a late previous-user success hide a current-user write failure', async () => {
    const oldUserWrite = createDeferred<{ sessionRevision: string }>()
    const currentUserWrite = createDeferred<{ sessionRevision: string }>()
    const currentUserError = new Error('current user write failed')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession
      .mockImplementationOnce(() => oldUserWrite.promise)
      .mockImplementationOnce(() => currentUserWrite.promise)
    writeActiveSessionBackup('user-1', remoteSession, { baseRevision: null, unsynced: true })
    const { result, rerender } = renderHook(
      ({ uid }: { uid: string }) => useActiveSession(uid),
      { initialProps: { uid: 'user-1' } },
    )

    await act(async () => {
      window.dispatchEvent(new Event('pagehide'))
      await Promise.resolve()
    })
    act(() => {
      result.current.beginClosure('discard', remoteSession)
      result.current.confirmClosure()
    })
    rerender({ uid: 'user-2' })
    const currentUserSession: ActiveWorkout = {
      ...remoteSession,
      sessionId: 'current-user-session',
    }
    act(() => {
      useWorkoutStore.getState().hydrateFromDoc(currentUserSession)
      window.dispatchEvent(new Event('pagehide'))
    })

    await act(async () => {
      currentUserWrite.reject(currentUserError)
      await currentUserWrite.promise.catch(() => undefined)
      await Promise.resolve()
    })
    expect(result.current.activeSessionSyncStatus).toBe('failed')
    expect(consoleError).toHaveBeenCalledWith('[active session save error]', currentUserError)

    await act(async () => {
      oldUserWrite.resolve({ sessionRevision: 'revision-old-user' })
      await oldUserWrite.promise
      await Promise.resolve()
    })

    expect(useWorkoutStore.getState().active?.sessionId).toBe(currentUserSession.sessionId)
    expect(result.current.activeSessionSyncStatus).toBe('failed')
    expect(consoleError).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })

  it.each(['continue', 'discard'] as const)('distinguishes a stale %s from a remote close while saving', async choice => {
    const local = { ...editableRemoteSession, startedAt: staleRemoteSession.startedAt, label: 'Edited locally' }
    writeActiveSessionBackup('user-1', local, { baseRevision: 'revision-initial', unsynced: true })
    const { result, unmount } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({ ...initialSnapshot, session: { ...local, label: 'On the server' } }))
    const closed = { ...initialSnapshot, session: null, sessionRevision: null }
    if (choice === 'continue') {
      const reply = createDeferred<{ sessionRevision: string }>()
      saveActiveSession.mockReturnValueOnce(reply.promise)
      let saving!: Promise<unknown>
      await act(async () => { saving = result.current.continueStaleSession() })
      act(() => listener.current?.(closed))
      await act(async () => { reply.reject(new ActiveSessionConflictError()); await saving })
      expect(useWorkoutStore.getState().displaced?.session.label).toBe(local.label)
    } else {
      const reply = createDeferred<void>()
      discardStaleSessionLifecycle.mockImplementationOnce(async ({ clearConfirmed }) => {
        await reply.promise
        clearConfirmed()
        return { status: 'discarded', replacement: null }
      })
      let discard!: Promise<unknown>
      await act(async () => { discard = result.current.discardStaleSession() })
      unmount()
      renderHook(() => usePassiveActiveSessionSync('user-1'))
      await act(async () => { reply.resolve(); await discard })
      act(() => listener.current?.(closed))
      expect(useWorkoutStore.getState().displaced).toBeNull()
      expect(readActiveSessionBackupRecord('user-1')).toBeNull()
    }
  })

  it('returns completed when the current stale session is continued successfully', async () => {
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    let outcome: Awaited<ReturnType<typeof result.current.continueStaleSession>>
    await act(async () => {
      outcome = await result.current.continueStaleSession()
    })

    expect(outcome!).toEqual({ status: 'completed' })
  })

  it('keeps a locally refreshed stale session available for sync retry when persistence fails', async () => {
    const currentError = new Error('current continuation failed')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession.mockRejectedValueOnce(currentError)
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    await act(async () => {
      await expect(result.current.continueStaleSession()).resolves.toEqual({ status: 'sync_failed' })
    })
    expect(useWorkoutStore.getState().active?.sessionId).toBe(staleRemoteSession.sessionId)
    expect(result.current.activeSessionSyncStatus).toBe('failed')
    expect(consoleError).toHaveBeenCalledWith('[continue stale session persistence error]', currentError)
    consoleError.mockRestore()
  })

  it('ignores a stale continuation failure superseded by a newer same-session retry', async () => {
    const continuationWrite = createDeferred<{ sessionRevision: string }>()
    const retryWrite = createDeferred<{ sessionRevision: string }>()
    const staleError = new Error('superseded continuation failed')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession
      .mockImplementationOnce(() => continuationWrite.promise)
      .mockImplementationOnce(() => retryWrite.promise)
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    let continuationOperation!: ReturnType<typeof result.current.continueStaleSession>
    act(() => {
      continuationOperation = result.current.continueStaleSession()
    })
    let retryOperation!: ReturnType<typeof result.current.retryActiveSessionSync>
    act(() => {
      retryOperation = result.current.retryActiveSessionSync()
    })

    let outcome!: Awaited<typeof continuationOperation>
    await act(async () => {
      continuationWrite.reject(staleError)
      outcome = await continuationOperation
    })
    await act(async () => {
      retryWrite.resolve({ sessionRevision: 'revision-retry' })
      await retryOperation
    })

    expect(outcome).toEqual({ status: 'ignored' })
    expect(useWorkoutStore.getState().active?.sessionId).toBe(staleRemoteSession.sessionId)
    expect(result.current.activeSessionSyncStatus).toBe('idle')
    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('returns ignored for a late continuation success after confirmed closure', async () => {
    const continuationWrite = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockImplementationOnce(() => continuationWrite.promise)
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    let operation!: ReturnType<typeof result.current.continueStaleSession>
    act(() => {
      operation = result.current.continueStaleSession()
    })
    const refreshedSession = useWorkoutStore.getState().active
    expect(refreshedSession).not.toBeNull()
    act(() => {
      result.current.beginClosure('discard', refreshedSession)
      result.current.confirmClosure()
    })

    let outcome: Awaited<typeof operation>
    await act(async () => {
      continuationWrite.resolve({ sessionRevision: 'revision-continuation' })
      outcome = await operation
    })

    expect(outcome!).toEqual({ status: 'ignored' })
    expect(useWorkoutStore.getState().active).toBeNull()
  })

  it('returns ignored instead of rejecting a continuation invalidated by uid change', async () => {
    const continuationWrite = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockImplementationOnce(() => continuationWrite.promise)
    const { result, rerender } = renderHook(
      ({ uid }: { uid: string }) => useActiveSession(uid),
      { initialProps: { uid: 'user-1' } },
    )
    act(() => listener.current?.({
      session: staleRemoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    let operation!: ReturnType<typeof result.current.continueStaleSession>
    act(() => {
      operation = result.current.continueStaleSession()
    })
    await act(async () => {
      await Promise.resolve()
    })
    rerender({ uid: 'user-2' })

    let outcome: Awaited<typeof operation>
    await act(async () => {
      continuationWrite.reject(new Error('old continuation failed'))
      outcome = await operation
    })

    expect(outcome!).toEqual({ status: 'ignored' })
  })

  it('returns ignored for a continuation completed after unmount', async () => {
    const continuationWrite = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockImplementationOnce(() => continuationWrite.promise)
    const { result, unmount } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    let operation!: ReturnType<typeof result.current.continueStaleSession>
    act(() => {
      operation = result.current.continueStaleSession()
    })
    unmount()
    continuationWrite.resolve({ sessionRevision: 'revision-continuation' })

    await expect(operation).resolves.toEqual({ status: 'ignored' })
  })

  it('returns discarded for a valid stale discard even though that session is now closed', async () => {
    discardStaleSessionLifecycle.mockImplementationOnce(async (
      dependencies: { clearConfirmed(): void },
    ) => {
      dependencies.clearConfirmed()
      return { status: 'discarded', replacement: null }
    })
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    let outcome: Awaited<ReturnType<typeof result.current.discardStaleSession>>
    await act(async () => {
      outcome = await result.current.discardStaleSession()
    })

    expect(outcome!).toEqual({ status: 'discarded', replacement: null })
  })

  it('returns ignored for a stale discard result invalidated by uid change', async () => {
    const lifecycle = createDeferred<{ status: 'discarded'; replacement: null }>()
    discardStaleSessionLifecycle.mockReturnValueOnce(lifecycle.promise)
    const { result, rerender } = renderHook(
      ({ uid }: { uid: string }) => useActiveSession(uid),
      { initialProps: { uid: 'user-1' } },
    )
    act(() => listener.current?.({
      session: staleRemoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    let operation!: ReturnType<typeof result.current.discardStaleSession>
    await act(async () => {
      operation = result.current.discardStaleSession()
    })
    expect(discardStaleSessionLifecycle).toHaveBeenCalledOnce()
    rerender({ uid: 'user-2' })
    lifecycle.resolve({ status: 'discarded', replacement: null })

    await expect(operation).resolves.toEqual({ status: 'ignored' })
  })

  it('returns ignored instead of rejecting a stale discard invalidated by unmount', async () => {
    const lifecycle = createDeferred<{ status: 'discarded'; replacement: null }>()
    discardStaleSessionLifecycle.mockReturnValueOnce(lifecycle.promise)
    const { result, unmount } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: staleRemoteSession,
      fromCache: false,
      hasPendingWrites: false,
    }))

    let operation!: ReturnType<typeof result.current.discardStaleSession>
    await act(async () => {
      operation = result.current.discardStaleSession()
    })
    expect(discardStaleSessionLifecycle).toHaveBeenCalledOnce()
    unmount()
    lifecycle.reject(new Error('old discard failed'))

    await expect(operation).resolves.toEqual({ status: 'ignored' })
  })
})
