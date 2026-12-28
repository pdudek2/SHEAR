import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import AppLayout from '../AppLayout'

const bottomNavMounts = vi.hoisted(() => ({ count: 0 }))

vi.mock('../TopNav', () => ({ default: () => null }))
vi.mock('../BottomNav', () => ({
  default: function MockBottomNav() {
    useEffect(() => { bottomNavMounts.count += 1 }, [])
    return <nav data-testid="bottom-nav" />
  },
}))
vi.mock('../../hooks/usePassiveActiveSessionSync', () => ({ usePassiveActiveSessionSync: () => {} }))

afterEach(() => {
  bottomNavMounts.count = 0
  vi.restoreAllMocks()
})

it('keeps focus when the new page has already received input focus before the next frame', () => {
  vi.useFakeTimers()
  try {
    render(
      <MemoryRouter initialEntries={['/templates/new']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/templates/new" element={<textarea aria-label="Plan text" />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    const field = screen.getByRole('textbox')
    act(() => field.focus())
    act(() => vi.advanceTimersToNextFrame())
    expect(field).toHaveFocus()
  } finally {
    vi.useRealTimers()
  }
})

function NavPage({ label, to }: { label: string; to: string }) {
  const navigate = useNavigate()
  return <button type="button" onClick={() => navigate(to)}>{label}</button>
}

it('keeps BottomNav mounted across tab switches instead of remounting on every route change', () => {
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<NavPage label="Go History" to="/history" />} />
          <Route path="/history" element={<NavPage label="Go Progress" to="/progress" />} />
          <Route path="/progress" element={<NavPage label="Go Today" to="/dashboard" />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
  expect(bottomNavMounts.count).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Go History' }))
  fireEvent.click(screen.getByRole('button', { name: 'Go Progress' }))
  fireEvent.click(screen.getByRole('button', { name: 'Go Today' }))
  expect(bottomNavMounts.count).toBe(1)
})

it('does not leave data-entering stuck under prefers-reduced-motion or apply route-rise to workout focus shell', () => {
  const originalMatchMedia = window.matchMedia
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia
  try {
    const { container } = render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/dashboard" element={<NavPage label="Go History" to="/history" />} />
            <Route path="/history" element={<NavPage label="Go Workout" to="/workout/new" />} />
            <Route path="/workout/new" element={<div>Session</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Go History' }))
    expect(container.querySelector('.route-content')).not.toHaveAttribute('data-entering')

    window.matchMedia = originalMatchMedia
    fireEvent.click(screen.getByRole('button', { name: 'Go Workout' }))
    expect(container.querySelector('.route-content')).not.toHaveAttribute('data-entering')
  } finally {
    window.matchMedia = originalMatchMedia
  }
})
