import { requireUserId } from './_lib/auth.js'
import { discardSessionForUser } from './_lib/workoutClosure.js'
import { type ApiRequest, type ApiResponse, readJsonBody, sendApiError, sendJson } from './_lib/http.js'

interface DiscardSessionBody {
  sessionId?: unknown
  sessionRevision?: unknown
}

const MAX_DISCARD_BODY_BYTES = 8 * 1024

export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' })
    return
  }

  try {
    const userId = await requireUserId(req)
    const body = await readJsonBody<DiscardSessionBody>(req, { maxBytes: MAX_DISCARD_BODY_BYTES })
    const result = await discardSessionForUser(userId, body.sessionId, { sessionRevision: body.sessionRevision })
    sendJson(res, 200, result)
  } catch (error) {
    sendApiError(res, error, {
      fallbackMessage: 'Could not discard the session.',
      fallbackStatus: 500,
    })
  }
}
