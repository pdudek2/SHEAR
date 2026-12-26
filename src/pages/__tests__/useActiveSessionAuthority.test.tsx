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
const claimActiveSession = vi.hoisted(() => vi.fn(async (_uid: string, candidate: ActiveWorkout) => ({
  session: candidate,
  sessionRevision: 'revision-claimed',
})))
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

import { useActiveSession } from '../../hooks/useActiveSession'
import {
  readWorkoutClosureIntent,
  writeWorkoutClosureIntent,
  type WorkoutClosureIntent,
} from '../../lib/workoutClosureIntent'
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

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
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
    'never resurrects an unsaved backup when authority closed or replaced it: %j', async (authoritative) => {
      writeActiveSessionBackup('user-1', editableRemoteSession, { baseRevision: 'revision-initial', unsynced: true })
      renderHook(() => useActiveSession('user-1'))
      await act(async () => listener.current?.({
        session: authoritative, sessionRevision: authoritative ? 'replacement-revision' : null,
        fromCache: false, hasPendingWrites: false,
      }))
      expect(useWorkoutStore.getState().active?.sessionId ?? null).toBe(authoritative?.sessionId ?? null)
      expect(saveActiveSession).not.toHaveBeenCalled()
    },
  )

  it('flushes an edit when navigating away before debounce', async () => {
    vi.useFakeTimers()
    const { unmount } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    unmount()
    await act(async () => { await Promise.resolve() })
    expect(saveActiveSession).toHaveBeenCalledWith('user-1', expect.objectContaining({
      exercises: [expect.objectContaining({ sets: [expect.objectContaining({ reps: '9' })] })],
    }), 'revision-initial')
    expect(readActiveSessionBackupRecord('user-1')?.unsynced).toBe(false)
  })

  it('does not send the detached final write after the account changes', async () => {
    const { unmount } = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    act(() => useWorkoutStore.getState().updateSet(0, 0, 'reps', '9'))
    unmount()
    useAuthStore.getState().setUser({ uid: 'user-2' } as User)
    await act(async () => { await Promise.resolve() })
    expect(saveActiveSession).not.toHaveBeenCalled()
  })

  it('serializes a remount behind the pending navigation write without losing its revision', async () => {
    const pending = createDeferred<{ sessionRevision: string }>()
    saveActiveSession.mockImplementationOnce(() => pending.promise)
    const first = renderHook(() => useActiveSession('user-1'))
    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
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

  it('edits a cached copy right away when its backup carries the revision of the same session', () => {
    useWorkoutStore.getState().hydrateFromDoc(editableRemoteSession)
    writeActiveSessionBackup('user-1', editableRemoteSession, { baseRevision: 'revision-launch', unsynced: false })
    const { result } = renderHook(() => useActiveSession('user-1'))

    act(() => listener.current?.({
      session: editableRemoteSession, sessionRevision: null, fromCache: true, hasPendingWrites: true,
    }))

    expect(result.current.ready).toBe(true)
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

  it('drops a closure the server rejected so the stored request cannot lock the workout again', async () => {
    writeWorkoutClosureIntent('user-1', { action: 'finish', session: editableRemoteSession, createdAt: 1 })
    const { result } = renderHook(() => useActiveSession('user-1'))
    expect(result.current.closureState).toBe('closure_unconfirmed')

    const rejection = Object.assign(new Error('Invalid set reps.'), { kind: 'definitive', status: 400 })
    await act(async () => { await result.current.markClosureError(rejection as never) })

    expect(result.current.closureState).toBe('closure_rejected')
    expect(result.current.closureIntent).toBeNull()
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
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

  it('keeps the edit base revision when a newer remote snapshot arrives before autosave', async () => {
    vi.useFakeTimers()
    renderHook(() => useActiveSession('user-1'))

    act(() => listener.current?.({
      session: editableRemoteSession,
      sessionRevision: 'revision-initial',
      fromCache: false,
      hasPendingWrites: false,
    }))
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
    // The edit's own debounced save sends it, still against the revision it was made on.
    await act(async () => { await vi.advanceTimersByTimeAsync(400) })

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

  it('retains the originally confirmed discard revision after an ambiguous response and a newer snapshot', async () => {
    const { result } = renderHook(() => useActiveSession('user-1'))
    await act(async () => listener.current?.({
      session: editableRemoteSession, sessionRevision: 'revision-initial', fromCache: false, hasPendingWrites: false,
    }))
    act(() => {
      result.current.beginClosure('discard', editableRemoteSession)
      result.current.markClosureUnconfirmed()
    })
    await act(async () => listener.current?.({
      session: { ...editableRemoteSession, label: 'New on Android' }, sessionRevision: 'newer', fromCache: false, hasPendingWrites: false,
    }))
    act(() => { result.current.beginClosure('discard', editableRemoteSession) })
    expect(readWorkoutClosureIntent('user-1')).toMatchObject({ action: 'discard', discardRevision: 'revision-initial' })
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

  it('refuses a finish without a network at once instead of waiting for the save to give up', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { result } = renderHook(() => useActiveSession('user-1'))
    act(() => useWorkoutStore.getState().hydrateFromDoc(remoteSession))
    saveActiveSession.mockClear()
    let intent: WorkoutClosureIntent | null = null
    act(() => { intent = result.current.beginClosure('finish', remoteSession) })
    await act(async () => { await result.current.prepareFinishClosure(intent!) })

    expect(saveActiveSession).not.toHaveBeenCalled()
    expect(result.current.closureState).toBe('idle')
    expect(readWorkoutClosureIntent('user-1')).toBeNull()
    expect(result.current.activeSessionSyncStatus).toBe('failed')
    onLine.mockRestore()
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

  it('keeps the acknowledged replacement revision when the confirmed deletion snapshot arrives late', async () => {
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
      listener.current?.({
        session: null,
        sessionRevision: null,
        fromCache: false,
        hasPendingWrites: false,
      })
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
  })

  it('ignores a late failed write for the first of two confirmed closed sessions', async () => {
    const closedWrite = createDeferred<{ sessionRevision: string }>()
    const saveError = new Error('permission-denied')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    saveActiveSession.mockImplementationOnce(() => closedWrite.promise)
    useWorkoutStore.getState().hydrateFromDoc(remoteSession)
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
    useWorkoutStore.getState().hydrateFromDoc(remoteSession)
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
    useWorkoutStore.getState().hydrateFromDoc(remoteSession)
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
    useWorkoutStore.getState().hydrateFromDoc(remoteSession)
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
    act(() => {
      operation = result.current.discardStaleSession()
    })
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
    act(() => {
      operation = result.current.discardStaleSession()
    })
    unmount()
    lifecycle.reject(new Error('old discard failed'))

    await expect(operation).resolves.toEqual({ status: 'ignored' })
  })
})
