import { createContext, useContext } from 'react'
import { type Location, type NavigateFunction, type NavigateOptions } from 'react-router-dom'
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
): void {
  const isCurrentRoute = current
    ? current.pathname === to && !current.search && !current.hash
    : Boolean(fallbackCurrent)
  if (isCurrentRoute) {
    if (pending && (pending.pathname !== to || pending.search || pending.hash)) {
      navigate(to, {
        replace: true,
        state: current ? preserveVisitState(current) : undefined,
      })
    }
    return
  }
  navigateWithAppTransition(navigate, to, options)
}
