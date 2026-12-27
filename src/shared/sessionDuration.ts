export const MAX_ACTIVE_SESSION_AGE_MS = 12 * 60 * 60 * 1000

export function isActiveSessionStale(
  session: { startedAt: number } | null,
  now = Date.now(),
): boolean {
  if (!session || !Number.isFinite(session.startedAt)) return false
  return now - session.startedAt > MAX_ACTIVE_SESSION_AGE_MS
}

type SessionStart = { sessionId: string; startedAt: number }
export type SessionVisit = SessionStart & { stale: boolean }

// Keep the decision through edits and acknowledgements. A new visit starts without a previous one.
export function sessionVisit(previous: SessionVisit | null, session: SessionStart | null, now = Date.now()): SessionVisit | null {
  if (!session) return null
  const { sessionId, startedAt } = session
  if (previous?.sessionId === sessionId && Object.is(previous.startedAt, startedAt)) return previous
  return { sessionId, startedAt, stale: isActiveSessionStale(session, now) }
}

export function refreshStaleActiveSession<T extends { startedAt: number }>(
  session: T,
  now = Date.now(),
): T {
  return {
    ...session,
    startedAt: now,
  }
}

export function getCappedWorkoutFinishedAt(startedAt: number, now = Date.now()): number {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return now
  // startedAt comes from the device clock, so a fast device can start "after" the server finishes it.
  if (now <= startedAt) return startedAt
  return Math.min(now, startedAt + MAX_ACTIVE_SESSION_AGE_MS)
}

export function getStaleSessionAgeLabel(startedAt: number, now = Date.now()): string {
  const ageMs = Math.max(0, now - startedAt)
  const days = Math.floor(ageMs / 86_400_000)
  if (days >= 1) return `${days} ${days === 1 ? 'day' : 'days'}`

  const hours = Math.max(1, Math.floor(ageMs / 3_600_000))
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
}

// An imported workout ends when it starts: its file had no times, so no duration is shown.
export const hasRecordedDuration = (start: number, end: number) => end > start

export function formatWorkoutDuration(start: number, end: number): string {
  const minutes = Math.round((getCappedWorkoutFinishedAt(start, end) - start) / 60_000)
  if (minutes < 1) return '< 1 min'
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${minutes / 60} h`
}
