import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { User } from 'firebase/auth'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ActiveWorkoutReturnBar from '../ActiveWorkoutReturnBar'
import { clearWorkoutClosureIntent, writeWorkoutClosureIntent } from '../../lib/workoutClosureIntent'
import { useAuthStore } from '../../store/authStore'
import { useWorkoutStore, type ActiveWorkout } from '../../store/workoutStore'

const activeSession: ActiveWorkout = {
  sessionId: 'session-1',
  startedAt: Date.UTC(2026, 8, 8, 10, 0),
  label: 'Upper body with a deliberately long session label',
  exercises: [{
    exerciseId: 'bench-press',
    exerciseSource: 'global',
    name: 'Bench Press',
    sets: [{ weight: '80', reps: '5', done: true }],
  }],
}

function renderBar(path = '/history') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ActiveWorkoutReturnBar />
      <Routes>
        <Route path="/workout/new" element={<output>Workout route</output>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('ActiveWorkoutReturnBar', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2026, 8, 8, 10, 5, 5))
    useAuthStore.setState({ user: { uid: 'user-1' } as User, loading: false })
    useWorkoutStore.getState().clearWorkout()
  })

  afterEach(() => vi.useRealTimers())

  it('keeps a pending Finish available without an active clock or a promise to resume', () => {
    const intent = { action: 'finish' as const, session: activeSession, createdAt: Date.now() }
    useWorkoutStore.getState().hydrateFromDoc(activeSession)
    renderBar()
    act(() => writeWorkoutClosureIntent('user-1', intent))
    try {
      expect(screen.getByRole('button')).toHaveAccessibleName(/Check save/)
      expect(screen.getByRole('button')).not.toHaveTextContent(/Resume|05:05|rest/)
      act(() => useWorkoutStore.getState().clearWorkout())
      expect(screen.getByRole('button')).toHaveAccessibleName(/Check save/)
    } finally {
      act(() => clearWorkoutClosureIntent('user-1', intent))
    }
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('returns to the unchanged active session without claiming cloud persistence', () => {
    useWorkoutStore.getState().hydrateFromDoc(activeSession)
    renderBar()

    const region = screen.getByRole('region', { name: 'Active workout' })
    expect(region).toHaveTextContent(activeSession.label!)
    expect(region).toHaveTextContent('05:05')
    expect(region).not.toHaveTextContent(/saved|cloud/i)
    expect(region).not.toHaveTextContent('rest')

    expect(screen.getByRole('button')).toHaveAccessibleName(`Resume ${activeSession.label} 05:05`)
    act(() => useWorkoutStore.getState().startRestTimer(90))
    expect(region).toHaveTextContent('rest 1:30')
    expect(screen.getByRole('button')).toHaveAccessibleName(`Resume ${activeSession.label} 05:05 · rest 1:30`)
    act(() => { vi.advanceTimersByTime(91_000) })
    expect(region).not.toHaveTextContent('rest')

    fireEvent.click(screen.getByRole('button', { name: /^Resume/ }))

    expect(screen.getByText('Workout route')).toBeInTheDocument()
    expect(useWorkoutStore.getState().active).toMatchObject(activeSession)
  })

  describe('rest line', () => {
    const running = new Set<object>()
    const animate = vi.fn<(frames: Keyframe[], options: KeyframeAnimationOptions) => object>(() => {
      const animation = { cancel: () => running.delete(animation) }
      running.add(animation)
      return animation
    })
    let rendered = true
    let resized = () => {}
    beforeEach(() => {
      running.clear()
      animate.mockClear()
      rendered = true
      vi.stubGlobal('DOMMatrixReadOnly', class { a = 1 })
      vi.stubGlobal('ResizeObserver', class {
        constructor(callback: () => void) { resized = callback }
        observe() {}
        disconnect() {}
      })
      Object.assign(HTMLElement.prototype, { animate, getAnimations: () => [...running], checkVisibility: () => rendered })
      useWorkoutStore.getState().hydrateFromDoc(activeSession)
      useWorkoutStore.getState().startRestTimer(90)
    })
    afterEach(() => {
      cleanup()
      vi.unstubAllGlobals()
      for (const name of ['animate', 'getAnimations', 'checkVisibility']) Reflect.deleteProperty(HTMLElement.prototype, name)
    })
    const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

    it('empties in one animation while the text counts whole seconds, and never buzzes', () => {
      const vibrate = vi.fn()
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate })
      pass(400)
      renderBar()
      const region = screen.getByRole('region', { name: 'Active workout' })
      pass(599)
      expect(region).toHaveTextContent('rest 1:30')
      pass(1)
      expect(region).toHaveTextContent('rest 1:29')
      pass(89_000)
      expect(region).not.toHaveTextContent('rest')
      expect(animate).toHaveBeenCalledTimes(1)
      expect(animate.mock.calls[0]![1]).toMatchObject({ duration: 89_600 })
      expect(vibrate).not.toHaveBeenCalled()
      Reflect.deleteProperty(navigator, 'vibrate')
    })

    it('stops while the bar is not displayed and goes on from the time left', () => {
      rendered = false
      renderBar()
      expect(animate).not.toHaveBeenCalled()
      pass(20_000)
      rendered = true
      resized()
      resized()
      expect(animate).toHaveBeenCalledTimes(1)
      expect(animate.mock.calls[0]![1]).toMatchObject({ duration: 70_000 })
      rendered = false
      resized()
      expect(running.size).toBe(0)
    })

    it.each(['/dashboard', '/workout/new'])('keeps no clock on %s, which has its own way back', (path) => {
      renderBar(path)
      expect(vi.getTimerCount()).toBe(0)
      expect(animate).not.toHaveBeenCalled()
    })
  })

  it('returns to an explicitly started empty session without replacing its identity', () => {
    const emptySession: ActiveWorkout = {
      sessionId: 'empty-session',
      startedAt: Date.UTC(2026, 8, 8, 10, 3),
      exercises: [],
    }
    useWorkoutStore.getState().hydrateFromDoc(emptySession)
    renderBar()

    expect(screen.getByRole('region', { name: 'Active workout' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Resume/ }))

    expect(screen.getByText('Workout route')).toBeInTheDocument()
    expect(useWorkoutStore.getState().active).toMatchObject(emptySession)
  })

  it('stays hidden without authoritative work and disappears after a terminal update', () => {
    renderBar()
    expect(screen.queryByRole('region', { name: 'Active workout' })).not.toBeInTheDocument()

    act(() => useWorkoutStore.getState().hydrateFromDoc(activeSession))
    expect(screen.getByRole('region', { name: 'Active workout' })).toBeInTheDocument()

    act(() => useWorkoutStore.getState().clearWorkout())
    expect(screen.queryByRole('region', { name: 'Active workout' })).not.toBeInTheDocument()
  })

  it('hides on the active workout route and across the existing account-change reset', () => {
    useWorkoutStore.getState().hydrateFromDoc(activeSession)
    const activeRoute = renderBar('/workout/new')
    expect(screen.queryByRole('region', { name: 'Active workout' })).not.toBeInTheDocument()
    activeRoute.unmount()

    renderBar()
    expect(screen.getByRole('region', { name: 'Active workout' })).toBeInTheDocument()

    act(() => {
      useWorkoutStore.getState().clearWorkout()
      useAuthStore.getState().setUser({ uid: 'user-2' } as User)
    })
    expect(screen.queryByRole('region', { name: 'Active workout' })).not.toBeInTheDocument()

    act(() => useWorkoutStore.getState().hydrateFromDoc({ ...activeSession, sessionId: 'session-2' }))
    expect(screen.getByRole('region', { name: 'Active workout' })).toBeInTheDocument()
  })
})
