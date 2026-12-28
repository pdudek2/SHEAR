import { createContext, useContext, useState } from 'react'
import { useNavigate, type Location, type NavigateFunction, type NavigateOptions } from 'react-router-dom'
import { navigateWithAppTransition } from '../lib/viewTransitions'

export interface PendingNavigationState {
  current: Location | null
  pending: Location | null
}

export const PendingNavigationContext = createContext<PendingNavigationState>({ current: null, pending: null })

export function usePendingNavigation(): PendingNavigationState {
  return useContext(PendingNavigationContext)
}

export function locationVisitKey(location: Pick<Location, 'key' | 'state'>): string {
  const state = location.state as { visitKey?: unknown } | null | undefined
  return typeof state?.visitKey === 'string' ? state.visitKey : location.key
}

export function preserveVisitState(location: Pick<Location, 'key' | 'state'>): unknown {
  const visitKey = locationVisitKey(location)
  const state = location.state
  if (state !== null && typeof state === 'object' && !Array.isArray(state)) {
    return { ...(state as Record<string, unknown>), visitKey }
  }
  return state === undefined || state === null ? { visitKey } : state
}

export function selectNavRoute(
  navigate: NavigateFunction,
  to: string,
  current: Location | null,
  pending: Location | null,
  options?: NavigateOptions,
  fallbackCurrent?: boolean,
): void | Promise<void> {
  const isCurrentRoute = current
    ? current.pathname === to && !current.search && !current.hash
    : Boolean(fallbackCurrent)
  if (isCurrentRoute) {
    if (pending && (pending.pathname !== to || pending.search || pending.hash)) {
      return navigate(to, {
        replace: true,
        state: current ? preserveVisitState(current) : undefined,
      })
    }
    return
  }
  return navigateWithAppTransition(navigate, to, options)
}

// Navigation for a set of tabs. `aim` is the tab just tapped, to light up at once: its page can take a while to render.
export function useTabNavigation(location: Location | null) {
  const navigate = useNavigate()
  const { pending } = usePendingNavigation()
  const [aimed, setAimed] = useState<{ to: string; from: string | undefined } | null>(null)
  if (aimed && aimed.from !== location?.key) setAimed(null)

  function go(to: string, options?: NavigateOptions, fallbackCurrent?: boolean) {
    const next = { to, from: location?.key }
    setAimed(next)
    // The address changes before the page does; when it has not, the way was blocked or another one was taken.
    void Promise.resolve(selectNavRoute(navigate, to, location, pending, options, fallbackCurrent)).then(() => {
      if (window.location.pathname !== to) setAimed((current) => current === next ? null : current)
    })
  }
  return { aim: aimed && aimed.from === location?.key ? aimed.to : null, go }
}
