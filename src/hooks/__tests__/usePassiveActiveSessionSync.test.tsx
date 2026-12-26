import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ActiveWorkout } from '../../store/workoutStore'

type Snapshot = { session: ActiveWorkout | null; sessionRevision: string | null; fromCache: boolean; hasPendingWrites: boolean }
const listener = vi.hoisted(() => ({ current: null as ((snapshot: Snapshot) => void) | null }))

vi.mock('../../lib/activeSessionService', () => ({
  subscribeToActiveSession: vi.fn((_uid: string, onChange: (snapshot: Snapshot) => void) => {
    listener.current = onChange
    return vi.fn()
  }),
}))

import { readActiveSessionBackupRecord, writeActiveSessionBackup } from '../../lib/activeSessionBackup'
import { writeWorkoutClosureIntent } from '../../lib/workoutClosureIntent'
import { useWorkoutStore } from '../../store/workoutStore'
import { usePassiveActiveSessionSync } from '../usePassiveActiveSessionSync'

const session = (reps: string): ActiveWorkout => ({
  sessionId: 'session-1',
  startedAt: 1,
  exercises: [{ exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: [{ weight: '80', reps, done: false }] }],
})

describe('usePassiveActiveSessionSync', () => {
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
    useWorkoutStore.getState().hydrateFromDoc(session('5'))
  })

  it('replaces the kept copy with a newer server version of the same session and its revision', () => {
    renderHook(() => usePassiveActiveSessionSync('user-1'))

    act(() => listener.current?.({ session: session('8'), sessionRevision: 'revision-2', fromCache: false, hasPendingWrites: false }))

    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('8')
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ baseRevision: 'revision-2', unsynced: false })
  })

  it('keeps edits this device has not saved yet', () => {
    writeActiveSessionBackup('user-1', session('5'), { baseRevision: 'revision-1', unsynced: true })
    renderHook(() => usePassiveActiveSessionSync('user-1'))

    act(() => listener.current?.({ session: session('8'), sessionRevision: 'revision-2', fromCache: false, hasPendingWrites: false }))

    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('5')
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ baseRevision: 'revision-1', unsynced: true })
  })

  it.each([null, session('8')])('keeps another tab’s pending workout through an earlier server snapshot %j', (previous) => {
    renderHook(() => usePassiveActiveSessionSync('user-1'))
    const next = { ...session('10'), sessionId: 'new-session' }
    const saved = writeActiveSessionBackup('user-1', next, { baseRevision: 'new', unsynced: true })
    act(() => listener.current?.({ session: previous, sessionRevision: previous ? 'old' : null, fromCache: false, hasPendingWrites: false }))

    expect(readActiveSessionBackupRecord('user-1')).toEqual(saved)
    expect(useWorkoutStore.getState().active?.sessionId).not.toBe(next.sessionId)
  })

  it('keeps a new local edit when an older Finish in another tab closed this session', () => {
    writeWorkoutClosureIntent('user-1', { action: 'finish', session: session('5'), createdAt: Date.now(), sessionRevision: 'revision-1' })
    useWorkoutStore.getState().clearWorkout()
    writeActiveSessionBackup('user-1', session('9'), { baseRevision: 'revision-1', unsynced: true })
    renderHook(() => usePassiveActiveSessionSync('user-1'))

    act(() => listener.current?.({ session: null, sessionRevision: null, fromCache: false, hasPendingWrites: false }))

    expect(useWorkoutStore.getState().displaced?.session.exercises[0].sets[0].reps).toBe('9')
    expect(readActiveSessionBackupRecord('user-1')?.displaced).toBe('closed')
  })

  it('shows and keeps unsaved edits after a reload empties the store', () => {
    writeActiveSessionBackup('user-1', session('7'), { baseRevision: 'revision-1', unsynced: true })
    useWorkoutStore.getState().clearWorkout()
    renderHook(() => usePassiveActiveSessionSync('user-1'))
    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('7')

    act(() => listener.current?.({ session: session('5'), sessionRevision: 'revision-1', fromCache: false, hasPendingWrites: false }))

    expect(useWorkoutStore.getState().active?.exercises[0].sets[0].reps).toBe('7')
    expect(readActiveSessionBackupRecord('user-1')).toMatchObject({ baseRevision: 'revision-1', unsynced: true })
    expect(readActiveSessionBackupRecord('user-1')?.session.exercises[0].sets[0].reps).toBe('7')
  })
})
