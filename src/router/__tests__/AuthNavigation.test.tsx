import { act, fireEvent, render, screen } from '@testing-library/react'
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
  signOut: vi.fn(async () => {}),
}))

vi.mock('../../lib/auth', () => ({ mayHaveSavedSession: chunks.hint, prepareUserSession: chunks.session, logoutUser: chunks.signOut }))
vi.mock('../../lib/userProfile', () => ({ getProfile: async () => ({ units: 'kg' }) }))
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

async function open(path: string, initialUid?: string | null, state: unknown = null) {
  window.history.replaceState(state, '', path)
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

it('does not apply an earlier logout to a replacement account', async () => {
  const logout = hold(chunks.logout)
  const identify = await open('/logout', 'A')
  expect(screen.getByRole('status')).toBeInTheDocument()
  await identify('B')
  await act(async () => logout.release())
  await act(() => vi.dynamicImportSettled())
  expect(chunks.signOut).not.toHaveBeenCalled()
  expect(window.location.pathname).toBe('/dashboard')
})

it('binds sign-out to its initiator even if auth changes before the logout route renders', async () => {
  const identify = await open('/dashboard', 'A')
  await identify('B', () => { void router.navigate('/logout') })
  expect(chunks.signOut).not.toHaveBeenCalled()
  expect(window.location.pathname).toBe('/dashboard')
})
