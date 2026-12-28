import { useMemo, useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, Outlet, RouterProvider, useLocation, useNavigate, useNavigation } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import BottomNav from '../BottomNav'
import TopNav from '../TopNav'
import { TrainSubNav } from '../TrainSubNav'
import { locationVisitKey, PendingNavigationContext } from '../../router/pendingNavigation'
import { savedWorkoutEntry } from '../../lib/savedWorkoutView'
import { useAuthStore } from '../../store/authStore'
import { useDashboardStore } from '../../store/dashboardStore'
import MobileInteractionProvider from '../MobileInteractionProvider'

function LocationProbe() {
  const { pathname, search, key } = useLocation()
  return <output data-testid="loc">{`${pathname}${search}|${key}`}</output>
}

const renderAt = (entry: Parameters<typeof MemoryRouter>[0]['initialEntries']) => render(
  <MemoryRouter initialEntries={entry}>
    <MobileInteractionProvider>
      <LocationProbe />
      <BottomNav />
    </MobileInteractionProvider>
  </MemoryRouter>,
)

describe('BottomNav on a workout page', () => {
  it('stays on the page that follows Finish, with Train as its tab', () => {
    renderAt([{ pathname: '/workout/saved-1', state: savedWorkoutEntry({ workoutId: 'saved-1', status: 'materialized' }) }])
    expect(screen.getByRole('navigation', { name: 'Bottom navigation' })).not.toHaveAttribute('aria-hidden')
    expect(screen.getByRole('button', { name: 'Train' })).toHaveAttribute('aria-current', 'page')
  })

  it('follows the plain workout page after a reload, which drops the saved view', () => {
    const { container } = renderAt([{ pathname: '/workout/saved-1', state: { ...savedWorkoutEntry({ workoutId: 'saved-1', status: 'materialized' }), savedWorkout: 'an-earlier-page-load' } }])
    expect(container.querySelector('nav')).toHaveAttribute('aria-hidden', 'true')
  })

  it('stays hidden on a workout opened from History, and on a malformed address', () => {
    const { container } = renderAt(['/workout/saved-1'])
    expect(container.querySelector('nav')).toHaveAttribute('aria-hidden', 'true')
    const malformed = renderAt([{ pathname: '/workout/%E0%A4%A', state: savedWorkoutEntry({ workoutId: 'saved-1', status: 'materialized' }) }])
    expect(malformed.container.querySelector('nav')).toHaveAttribute('aria-hidden', 'true')
  })
})

describe('Active tab retap preserves location.key without blocking sub-screen exit', () => {
  it('keeps location.key unchanged when retapping the exact active BottomNav route, but still exits sub-screens and query states', () => {
    const first = renderAt(['/dashboard'])
    const initial = screen.getByTestId('loc').textContent
    fireEvent.click(screen.getByRole('button', { name: 'Train' }))
    expect(screen.getByTestId('loc').textContent).toBe(initial)
    first.unmount()

    const sub = renderAt(['/templates'])
    fireEvent.click(screen.getByRole('button', { name: 'Train' }))
    expect(screen.getByTestId('loc').textContent).toMatch(/^\/dashboard\|/)
    sub.unmount()

    const coachPlan = renderAt(['/chat?mode=plan'])
    fireEvent.click(screen.getByRole('button', { name: 'Coach' }))
    expect(screen.getByTestId('loc').textContent).toMatch(/^\/chat\|/)
    coachPlan.unmount()

    const importView = renderAt(['/history/import'])
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    const historyAfterExit = screen.getByTestId('loc').textContent
    expect(historyAfterExit).toMatch(/^\/history\|/)
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    expect(screen.getByTestId('loc').textContent).toBe(historyAfterExit)
    importView.unmount()
  })

  it('keeps location.key unchanged when retapping the exact active TopNav route, but still exits sub-screens', () => {
    const first = render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <LocationProbe />
        <TopNav current="dashboard" />
      </MemoryRouter>,
    )
    const initial = screen.getByTestId('loc').textContent
    fireEvent.click(screen.getByRole('button', { name: 'Train' }))
    expect(screen.getByTestId('loc').textContent).toBe(initial)
    fireEvent.click(screen.getByRole('button', { name: 'SHEAR — home' }))
    expect(screen.getByTestId('loc').textContent).toBe(initial)
    first.unmount()

    const sub = render(
      <MemoryRouter initialEntries={['/templates']}>
        <LocationProbe />
        <TopNav current="templates" />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Train' }))
    expect(screen.getByTestId('loc').textContent).toMatch(/^\/dashboard\|/)
    sub.unmount()
  })

  it.each([
    { trigger: 'History', cancelWith: 'Train', targetPath: '/history', bar: 'bottom' as const },
    { trigger: 'Plans', cancelWith: 'Today', targetPath: '/templates', bar: 'subnav' as const },
    { trigger: 'History', cancelWith: 'Train', targetPath: '/history', bar: 'top' as const },
  ])('cancels a pending lazy navigation to $targetPath when tapping active $cancelWith ($bar) without pushing history', async ({ trigger, cancelWith, targetPath, bar }) => {
    let resolveLazy!: (mod: { Component: () => null }) => void
    const lazyPromise = new Promise<{ Component: () => null }>((resolve) => { resolveLazy = resolve })

    function Shell() {
      const current = useLocation()
      const { state, location: pendingLocation } = useNavigation()
      const pending = state === 'loading' ? (pendingLocation ?? null) : null
      const pendingNav = useMemo(() => ({ current, pending }), [current, pending])
      return (
        <PendingNavigationContext.Provider value={pendingNav}>
          <MobileInteractionProvider>
            <output data-testid="nav-state">{pending ? `loading:${pending.pathname}` : 'idle'}</output>
            <LocationProbe />
            {bar === 'top' && <TopNav current="dashboard" />}
            {bar === 'subnav' && <TrainSubNav current="/dashboard" />}
            <Outlet />
            {bar === 'bottom' && <BottomNav />}
          </MobileInteractionProvider>
        </PendingNavigationContext.Provider>
      )
    }

    const router = createMemoryRouter([
      {
        element: <Shell />,
        children: [
          { path: '/dashboard', element: <h1>Legs</h1> },
          { path: '/history', lazy: () => lazyPromise },
          { path: '/templates', lazy: () => lazyPromise },
        ],
      },
    ], { initialEntries: ['/dashboard'] })

    const view = render(<RouterProvider router={router} />)
    expect(router.state.location.pathname).toBe('/dashboard')
    const initialIdx = router.state.historyAction

    fireEvent.click(screen.getByRole('button', { name: trigger }))
    expect(screen.getByTestId('nav-state')).toHaveTextContent(`loading:${targetPath}`)
    // The tapped tab lights up at once; the page it names is still the old one.
    expect(screen.getByRole('button', { name: trigger })).toHaveAttribute('data-active', 'true')
    expect(screen.getByRole('button', { name: cancelWith })).toHaveAttribute('data-active', 'false')
    expect(screen.getByRole('button', { name: cancelWith })).toHaveAttribute('aria-current', 'page')

    fireEvent.click(screen.getByRole('button', { name: cancelWith }))
    expect(screen.getByRole('button', { name: cancelWith })).toHaveAttribute('data-active', 'true')
    expect(screen.getByTestId('nav-state')).toHaveTextContent('idle')

    await act(async () => {
      resolveLazy({ Component: () => null })
      await Promise.resolve()
    })
    expect(router.state.location.pathname).toBe('/dashboard')
    expect(router.state.historyAction).not.toBe('PUSH')
    expect(initialIdx).toBe('POP')

    const settled = screen.getByTestId('loc').textContent
    fireEvent.click(screen.getByRole('button', { name: cancelWith }))
    expect(screen.getByTestId('loc').textContent).toBe(settled)
    view.unmount()
  })

  it.each(['bottom', 'top'] as const)('preserves visit-keyed History search filters across workout detail Back after cancelling a pending Progress load (%s), while a fresh visit still starts clean', async (bar) => {
    useAuthStore.setState({ user: { uid: 'user-1' } } as never)
    useDashboardStore.getState().clearSnapshot()

    let resolveProgress!: (mod: { Component: () => React.JSX.Element }) => void
    const progressPromise = new Promise<{ Component: () => React.JSX.Element }>((resolve) => { resolveProgress = resolve })

    function HistoryStub() {
      const visit = locationVisitKey(useLocation())
      const navigate = useNavigate()
      const [query, setQuery] = useState(() => {
        const saved = useDashboardStore.getState().historyFilters
        return saved?.uid === 'user-1' && saved.visit === visit ? saved.filters.searchText : ''
      })
      return (
        <div>
          <input
            aria-label="Search workout history"
            value={query}
            onChange={(event) => {
              const next = event.target.value
              setQuery(next)
              useDashboardStore.setState({
                historyFilters: {
                  uid: 'user-1',
                  visit,
                  filters: { rangePreset: '90', searchOpen: true, searchText: next, activeCategory: null },
                },
              })
            }}
          />
          <button type="button" onClick={() => navigate('/workout/orbit-17')}>Orbit 17</button>
        </div>
      )
    }

    function WorkoutStub() {
      const navigate = useNavigate()
      return <button type="button" onClick={() => navigate(-1)}>Back</button>
    }

    function Shell() {
      const current = useLocation()
      const { state, location: pendingLocation } = useNavigation()
      const pending = state === 'loading' ? (pendingLocation ?? null) : null
      const pendingNav = useMemo(() => ({ current, pending }), [current, pending])
      return (
        <PendingNavigationContext.Provider value={pendingNav}>
          <MobileInteractionProvider>
            <LocationProbe />
            {bar === 'top' && <TopNav current="history" />}
            <Outlet />
            {bar === 'bottom' && <BottomNav />}
          </MobileInteractionProvider>
        </PendingNavigationContext.Provider>
      )
    }

    const router = createMemoryRouter([
      {
        element: <Shell />,
        children: [
          { path: '/history', element: <HistoryStub /> },
          { path: '/workout/:id', element: <WorkoutStub /> },
          { path: '/progress', lazy: () => progressPromise },
        ],
      },
    ], { initialEntries: ['/history'] })

    const view = render(<RouterProvider router={router} />)

    fireEvent.change(screen.getByRole('textbox', { name: 'Search workout history' }), { target: { value: 'Orbit 17' } })
    expect(screen.getByRole('textbox', { name: 'Search workout history' })).toHaveValue('Orbit 17')

    fireEvent.click(screen.getByRole('button', { name: 'Progress' }))
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    await act(async () => {
      resolveProgress({ Component: () => <h1>Progress</h1> })
      await Promise.resolve()
    })
    expect(router.state.location.pathname).toBe('/history')
    expect(screen.getByRole('textbox', { name: 'Search workout history' })).toHaveValue('Orbit 17')

    fireEvent.click(screen.getByRole('button', { name: 'Orbit 17' }))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('textbox', { name: 'Search workout history' })).toHaveValue('Orbit 17')

    fireEvent.click(screen.getByRole('button', { name: 'Progress' }))
    expect(await screen.findByRole('heading', { name: 'Progress' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    expect(screen.getByRole('textbox', { name: 'Search workout history' })).toHaveValue('')

    view.unmount()
  })

  it('preserves visitKey and existing route state across pending cancel on TrainSubNav and Profile, while fresh visits get a new visit key', async () => {
    let resolvePlans!: (mod: { Component: () => React.JSX.Element }) => void
    const plansPromise = new Promise<{ Component: () => React.JSX.Element }>((resolve) => { resolvePlans = resolve })
    let resolveHistory!: (mod: { Component: () => React.JSX.Element }) => void
    const historyPromise = new Promise<{ Component: () => React.JSX.Element }>((resolve) => { resolveHistory = resolve })

    function Shell() {
      const current = useLocation()
      const { state, location: pendingLocation } = useNavigation()
      const pending = state === 'loading' ? (pendingLocation ?? null) : null
      const pendingNav = useMemo(() => ({ current, pending }), [current, pending])
      return (
        <PendingNavigationContext.Provider value={pendingNav}>
          <MobileInteractionProvider>
            <output data-testid="visit-key">{locationVisitKey(current)}</output>
            <TopNav current={current.pathname === '/profile' ? 'profile' : 'exercises'} />
            <Outlet />
          </MobileInteractionProvider>
        </PendingNavigationContext.Provider>
      )
    }

    const router = createMemoryRouter([
      {
        element: <Shell />,
        children: [
          { path: '/exercises', element: <TrainSubNav current="/exercises" /> },
          { path: '/templates', lazy: () => plansPromise },
          { path: '/profile', element: <h1>Profile</h1> },
          { path: '/history', lazy: () => historyPromise },
        ],
      },
    ], { initialEntries: [{ pathname: '/exercises', state: { from: 'train' } }] })

    const view = render(<RouterProvider router={router} />)
    const originalVisit = screen.getByTestId('visit-key').textContent!

    fireEvent.click(screen.getByRole('button', { name: 'Plans' }))
    fireEvent.click(screen.getByRole('button', { name: 'Exercises' }))
    await act(async () => {
      resolvePlans({ Component: () => <TrainSubNav current="/templates" /> })
      await Promise.resolve()
    })

    expect(router.state.location.pathname).toBe('/exercises')
    expect(screen.getByTestId('visit-key').textContent).toBe(originalVisit)
    expect(router.state.location.state).toEqual({ from: 'train', visitKey: originalVisit })

    fireEvent.click(screen.getByRole('button', { name: 'Profile' }))
    const profileStateBefore = router.state.location.state as { returnTo: string; fromKey: string; scrollY: number }
    expect(profileStateBefore.returnTo).toBe('/exercises')
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    fireEvent.click(screen.getByRole('button', { name: 'Profile' }))
    await act(async () => {
      resolveHistory({ Component: () => <h1>History</h1> })
      await Promise.resolve()
    })
    expect(router.state.location.pathname).toBe('/profile')
    expect(router.state.location.state).toMatchObject(profileStateBefore)

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    fireEvent.click(screen.getByRole('button', { name: 'Plans' }))
    expect(await screen.findByRole('button', { name: 'Plans', current: 'page' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Exercises' }))
    expect(screen.getByTestId('visit-key').textContent).not.toBe(originalVisit)

    view.unmount()
  })
})
