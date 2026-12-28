import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { User } from 'firebase/auth'
import type { createBrowserRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'

let router: ReturnType<typeof createBrowserRouter>
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    createBrowserRouter: (...args: Parameters<typeof createBrowserRouter>) => {
      router = actual.createBrowserRouter(...args)
      return router
    },
  }
})

const chunks = vi.hoisted(() => ({
  hint: vi.fn(() => false),
  session: vi.fn(),
  dashboard: vi.fn(),
  logout: vi.fn(),
  workoutDetail: vi.fn(),
  loadedWorkoutDetail: vi.fn(),
  saveProfile: vi.fn(),
  signOut: vi.fn(async () => {
    const { useAuthStore } = await import('../../store/authStore')
    useAuthStore.getState().setUser(null)
  }),
}))

vi.mock('../../lib/auth', () => ({ mayHaveSavedSession: chunks.hint, prepareUserSession: chunks.session, logoutUser: chunks.signOut }))
vi.mock('../../lib/userProfile', () => ({
  getProfile: async (uid: string) => uid === 'new' ? null : { displayName: uid, units: 'kg' },
  updateProfile: chunks.saveProfile,
}))
vi.mock('../../lib/accountDeletionService', () => ({}))
vi.mock('../../lib/workoutService', () => ({ getFirstWorkoutAt: async () => null, getRecentWorkouts: async () => [] }))
vi.mock('../../lib/progressService', () => ({ getRecords: async () => ({ records: [] }) }))
vi.mock('../../components/AppLayout', async () => ({ default: (await import('react-router-dom')).Outlet }))
vi.mock('../pageLoaders', async (importOriginal) => ({
  ...await importOriginal<typeof import('../pageLoaders')>(),
  loadDashboardPage: async () => {
    await chunks.dashboard()
    return { default: () => <p>Dashboard</p> }
  },
  loadLogoutPage: async () => {
    await chunks.logout()
    return import('../../pages/LogoutPage')
  },
  loadWorkoutPage: async () => {
    const { useNavigate } = await import('react-router-dom')
    return {
      default: function MockWorkoutPage() {
        const navigate = useNavigate()
        return (
          <button
            type="button"
            onClick={() => navigate('/workout/phase-1-recovery', {
              replace: true,
              state: { workoutResult: { workoutId: 'phase-1-recovery', status: 'materialized' } },
            })}
          >
            Finish
          </button>
        )
      },
    }
  },
  loadWorkoutDetailPage: async () => {
    await chunks.workoutDetail()
    return { default: () => <h1>Workout saved</h1> }
  },
  loadedWorkoutDetailPage: () => chunks.loadedWorkoutDetail() ?? null,
}))

function hold(chunk: Mock) {
  let release!: () => void
  let fail!: (error: Error) => void
  chunk.mockReturnValue(new Promise<void>((resolve, reject) => {
    release = resolve
    fail = reject
  }))
  return { release, fail }
}

async function open(path?: string, initialUid?: string | null, state: unknown = null) {
  if (path) window.history.replaceState(state, '', path)
  const { useAuthStore } = await import('../../store/authStore')
  function identify(uid?: string | null) {
    useAuthStore.setState({ user: uid ? { uid } as User : null, loading: uid === undefined })
  }
  identify(initialUid)
  const { default: AppRouter } = await import('../index')
  render(<AppRouter />)
  await act(() => vi.dynamicImportSettled())
  return async (uid: string | null, beforeChange?: () => void) => {
    await act(async () => {
      beforeChange?.()
      identify(uid)
    })
    await act(() => vi.dynamicImportSettled())
  }
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
})

afterEach(() => {
  router.dispose()
  vi.restoreAllMocks()
})

const missingCode = new TypeError('Failed to fetch dynamically imported module')

it.each(['/login', '/register'])('shows progress after authentication on %s while Dashboard loads', async path => {
  const dashboard = hold(chunks.dashboard)
  const identify = await open(path, null)
  await identify('A')
  expect.soft(screen.queryByRole('status')).toBeInTheDocument()
  await act(async () => dashboard.release())
  expect(window.location.pathname).toBe('/dashboard')
  expect(screen.getByText('Dashboard')).toBeInTheDocument()
})

it.each(['loaded', 'failed'])('keeps new login input after sign-out when the previous route %s', async outcome => {
  const session = hold(chunks.session)
  const identify = await open('/login', null)
  await identify('A')
  await identify(null)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'b@example.com' } })
  await act(async () => outcome === 'loaded' ? session.release() : session.fail(missingCode))
  expect(window.location.pathname).toBe('/login')
  expect(screen.getByRole('textbox')).toHaveValue('b@example.com')
})

it('opens login on a private link even when the dashboard cannot load, then resumes after sign-in', async () => {
  const dashboard = hold(chunks.dashboard)
  const identify = await open('/dashboard', undefined, { idx: 2, key: 'old', usr: { planText: 'private' } })
  await identify(null)
  expect.soft(window.location.pathname).toBe('/login')
  expect(window.history.state.idx).toBe(2)
  expect(window.history.state.usr).toBeUndefined()
  expect.soft(screen.queryByRole('textbox')).toBeInTheDocument()
  expect(chunks.session).not.toHaveBeenCalled()
  expect(chunks.dashboard).not.toHaveBeenCalled()
  await identify('A')
  await act(async () => dashboard.release())
  await act(() => vi.dynamicImportSettled())
  expect(screen.getByText('Dashboard')).toBeInTheDocument()
  expect(window.history.state.idx).toBe(2)
})

it('can start loading the dashboard for a returning user without granting access on a stale hint', async () => {
  chunks.hint.mockReturnValue(true)
  const identify = await open('/dashboard')
  expect(chunks.dashboard).toHaveBeenCalled()
  expect(screen.queryByText('Dashboard')).not.toBeInTheDocument()
  await identify(null)
  expect(window.location.pathname).toBe('/login')
  expect(screen.getByRole('textbox')).toBeEnabled()
})

it('preserves a private deep link when the saved login is detected late', async () => {
  const identify = await open('/dashboard?source=pwa#today')
  await identify('A')
  expect(screen.getByText('Dashboard')).toBeInTheDocument()
  expect(window.location.href).toMatch(/\/dashboard\?source=pwa#today$/)
})

it('keeps the auth guard above failed private imports even when auth resolves later', async () => {
  chunks.hint.mockReturnValue(true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  chunks.session.mockRejectedValue(missingCode)
  const identify = await open('/dashboard')
  await identify(null)
  expect(window.location.pathname).toBe('/login')
  expect(screen.getByRole('textbox')).toBeEnabled()
})

it('offers a retry to the signed-in user and returns to login on sign-out', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  chunks.session.mockRejectedValue(missingCode)
  const identify = await open('/dashboard', 'A')
  expect(screen.getByRole('alert')).toContainElement(screen.getByRole('button'))
  await identify(null)
  expect(screen.getByRole('textbox')).toBeEnabled()
})

async function openProfile() {
  const identify = await open('/profile', 'A')
  await act(() => vi.dynamicImportSettled())
  return identify
}

function profileSignOutButton() {
  fireEvent.click(screen.getByRole('button', { name: 'Account' }))
  return screen.getByRole('button', { name: 'Sign out' })
}

async function beginLogout() {
  const logout = hold(chunks.logout)
  const identify = await openProfile()
  fireEvent.click(profileSignOutButton())
  await act(() => vi.dynamicImportSettled())
  expect(window.location.pathname + window.location.search + window.location.hash).toBe('/logout')
  expect(screen.getByRole('status')).toBeInTheDocument()
  expect(chunks.signOut).not.toHaveBeenCalled()
  async function finishImport() {
    await act(async () => logout.release())
    await act(() => vi.dynamicImportSettled())
  }
  return { identify, finishImport }
}

async function traverse(direction: 'back' | 'forward') {
  await act(() => new Promise<void>(resolve => {
    window.addEventListener('popstate', () => resolve(), { once: true })
    window.history[direction]()
  }))
  await act(() => vi.dynamicImportSettled())
}

it.each(['B', 'A'])('cancels logout on account replacement while the redirect loads, ending on %s', async uid => {
  const dashboard = hold(chunks.dashboard)
  const { identify, finishImport } = await beginLogout()
  await identify('B')
  expect(router.state.navigation.location?.pathname).toBe('/dashboard')
  if (uid === 'A') await identify(uid)
  await finishImport()
  await act(async () => dashboard.release())
  expect(chunks.signOut).not.toHaveBeenCalled()
  expect(window.location.pathname).toBe('/dashboard')
})

it('binds sign-out to its initiator even if auth changes before the logout route renders', async () => {
  const identify = await openProfile()
  const button = profileSignOutButton()
  await identify('B', () => { fireEvent.click(button) })
  expect(chunks.signOut).not.toHaveBeenCalled()
  expect(window.location.pathname).toBe('/dashboard')
})

it('does not let Forward sign out the next account after Back interrupted logout', async () => {
  const { identify, finishImport } = await beginLogout()
  await traverse('back')
  expect(window.location.pathname).toBe('/profile')
  await identify(null)
  await identify('B')
  expect(screen.getByText('Dashboard')).toBeInTheDocument()
  await traverse('forward')
  await finishImport()
  expect(chunks.signOut).not.toHaveBeenCalled()
  expect(window.location.pathname).toBe('/dashboard')
  const { useProfileStore } = await import('../../store/profileStore')
  expect(useProfileStore.getState().profileUid).toBe('B')
})

it.each(['A', 'B'])('resumes an unfinished logout on reload only for its owner, signed in as %s', async uid => {
  const { finishImport } = await beginLogout()
  cleanup()
  router.dispose()
  vi.resetModules()
  const identify = await open()
  await identify(uid)
  await finishImport()
  expect(chunks.signOut).toHaveBeenCalledTimes(uid === 'A' ? 1 : 0)
  expect(window.location.pathname).toBe(uid === 'A' ? '/login' : '/dashboard')
})

it('does not assign an owner to a legacy logout entry', async () => {
  await open('/logout', 'B')
  await act(() => vi.dynamicImportSettled())
  expect(chunks.signOut).not.toHaveBeenCalled()
  expect(window.location.pathname).toBe('/dashboard')
})

it('waits for the profile save before signing out its owner', async () => {
  const save = hold(chunks.saveProfile)
  await openProfile()
  fireEvent.click(screen.getByRole('button', { name: 'lbs' }))
  fireEvent.click(profileSignOutButton())
  fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }))
  expect(window.location.pathname).toBe('/profile')
  expect(chunks.signOut).not.toHaveBeenCalled()
  await act(async () => save.release())
  await act(() => vi.dynamicImportSettled())
  expect(chunks.signOut).toHaveBeenCalledTimes(1)
  expect(window.location.pathname).toBe('/login')
})

it('signs out from onboarding without a saved profile', async () => {
  await open('/onboarding', 'new')
  await act(() => vi.dynamicImportSettled())
  fireEvent.click(screen.getByRole('link', { name: 'Sign out' }))
  await act(() => vi.dynamicImportSettled())
  expect(chunks.signOut).toHaveBeenCalledTimes(1)
  expect(window.location.pathname).toBe('/login')
})

it('commits /workout/:id URL immediately after Finish with WorkoutDetailSkeleton even while WorkoutDetailPage chunk is held', async () => {
  const detailChunk = hold(chunks.workoutDetail)
  await open('/workout/new', 'A')
  fireEvent.click(await screen.findByRole('button', { name: 'Finish' }))

  expect(window.location.pathname).toBe('/workout/phase-1-recovery')
  const loading = document.querySelector('[data-recap="loading"]')
  expect(loading).not.toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('Loading summary…')

  await act(async () => detailChunk.release())
  expect(await screen.findByRole('heading', { name: 'Workout saved' })).toBeInTheDocument()
})

it('opens /workout/:id without a skeleton once its code is loaded', async () => {
  chunks.loadedWorkoutDetail.mockReturnValue(() => <h1>Loaded page</h1>)
  await open('/workout/new', 'A')
  fireEvent.click(await screen.findByRole('button', { name: 'Finish' }))
  expect(window.location.pathname).toBe('/workout/phase-1-recovery')
  expect(screen.getByRole('heading', { name: 'Loaded page' })).toBeInTheDocument()
  expect(document.querySelector('[data-recap]')).toBeNull()
})

it('shows archive WorkoutDetailSkeleton on direct /workout/:id load and recovers chunk failures through RouteError', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const detailChunk = hold(chunks.workoutDetail)
  await open('/workout/phase-1-recovery', 'A')

  expect(window.location.pathname).toBe('/workout/phase-1-recovery')
  expect(document.querySelector('[data-recap="archive-loading"]')).not.toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('Loading workout...')

  await act(async () => detailChunk.fail(new Error('Failed to fetch dynamically imported module: /assets/WorkoutDetailPage-abc12345.js')))
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this screen.')
})
