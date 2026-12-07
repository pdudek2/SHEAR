import { useSyncExternalStore } from 'react'

// Train's Shorten beside a running workout: that session's screen shows its Shorten sheet until the sheet is closed.
let requested: string | null = null
const listeners = new Set<() => void>()

export function requestCut(sessionId: string | null) {
  if (sessionId === requested) return
  requested = sessionId
  listeners.forEach((listener) => listener())
}
export function useCutRequest() {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => requested)
}
