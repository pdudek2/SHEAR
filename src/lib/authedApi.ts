import { clientHeaders } from './clientHeader'
import { auth } from './firebase'

export class ApiRejectedError extends Error {
  readonly status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
}

const API_TIMEOUT_MS = 15_000

export async function callAuthedApi<T>(path: string, body: unknown, expectedUid?: string, timeoutMs = API_TIMEOUT_MS): Promise<T> {
  const user = auth.currentUser
  if (!user) throw new Error('No active user session.')
  if (expectedUid && user.uid !== expectedUid) throw new ApiRejectedError('The user account has changed.')

  const idToken = await user.getIdToken().catch((error: unknown) => {
    throw new ApiRejectedError(error instanceof Error ? error.message : 'Could not authenticate.')
  })
  if (auth.currentUser !== user) throw new ApiRejectedError('The user account has changed.')

  // A request that never answers would leave a delete or save pending forever; every caller can retry safely.
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  let response: Response
  let payload: T | { error?: string } | null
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
    payload = await response.json().catch(() => null) as T | { error?: string } | null
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The server did not answer in time. Try again.')
    throw error
  } finally {
    clearTimeout(timeout)
  }
  if (!response.ok) {
    const errorPayload = payload as { error?: string } | null
    const message = errorPayload?.error ?? 'The server operation failed.'
    if (response.status >= 400 && response.status < 500) throw new ApiRejectedError(message,response.status)
    throw new Error(message)
  }
  if (!payload) throw new Error('Invalid server response.')
  return payload as T
}
