import { clientHeaders } from './clientHeader'
import { auth } from './firebase'

export type WorkoutClosureErrorKind = 'ambiguous' | 'definitive'
export type FinalizeWorkoutStatus = 'materialized' | 'projection_pending'

const CLOSURE_REQUEST_TIMEOUT_MS = 15_000

export interface FinalizeWorkoutResult {
  workoutId: string
  status: FinalizeWorkoutStatus
}

export interface DiscardWorkoutResult {
  status: 'discarded'
}

export class WorkoutClosureError extends Error {
  readonly kind: WorkoutClosureErrorKind
  readonly status?: number
  readonly code?: string
  readonly cause?: unknown

  constructor(
    kind: WorkoutClosureErrorKind,
    message: string,
    options: { status?: number; code?: string; cause?: unknown } = {},
  ) {
    super(message)
    this.name = 'WorkoutClosureError'
    this.kind = kind
    this.status = options.status
    this.code = options.code
    this.cause = options.cause
  }
}

export async function finalizeWorkout(
  sessionId: string,
  sessionRevision: string,
  requestedAt?: number,
): Promise<FinalizeWorkoutResult> {
  const result = await callClosureEndpoint('/api/finalize-workout', {
    sessionId,
    sessionRevision,
    requestedAt,
  })
  if (
    !isRecord(result)
    || result.workoutId !== sessionId
    || (result.status !== 'materialized' && result.status !== 'projection_pending')
  ) throw ambiguousResponse()
  return { workoutId: result.workoutId, status: result.status }
}

export async function discardWorkoutSession(sessionId: string, sessionRevision: string | null): Promise<DiscardWorkoutResult> {
  const result = await callClosureEndpoint('/api/discard-session', { sessionId, sessionRevision: sessionRevision ?? null })
  if (!isRecord(result) || result.status !== 'discarded') throw ambiguousResponse()
  return { status: 'discarded' }
}

async function callClosureEndpoint(path: string, body: unknown): Promise<unknown> {
  const user = auth.currentUser
  if (!user) {
    throw new WorkoutClosureError('definitive', 'No active user session.', {
      code: 'unauthenticated',
    })
  }

  const idToken = await user.getIdToken()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), CLOSURE_REQUEST_TIMEOUT_MS)
  let response: Response
  let payload: unknown
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: {
        ...clientHeaders,
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    payload = await response.json().catch(() => null) as unknown
  } catch (cause) {
    throw new WorkoutClosureError('ambiguous', 'Could not confirm session closure.', {
      cause,
    })
  } finally {
    clearTimeout(timeout)
  }

  if (response.ok) {
    if (payload === null) throw ambiguousResponse(response.status)
    return payload
  }

  if (response.status >= 400 && response.status < 500 && isStructuredError(payload)) {
    throw new WorkoutClosureError('definitive', payload.error, {
      status: response.status,
      ...(payload.code ? { code: payload.code } : {}),
    })
  }

  throw new WorkoutClosureError('ambiguous', 'Could not confirm session closure.', {
    status: response.status,
  })
}

function ambiguousResponse(status?: number): WorkoutClosureError {
  return new WorkoutClosureError('ambiguous', 'The server returned an unreadable response.', { status })
}

function isStructuredError(value: unknown): value is { error: string; code?: string } {
  return isRecord(value)
    && typeof value.error === 'string'
    && (value.code === undefined || typeof value.code === 'string')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
