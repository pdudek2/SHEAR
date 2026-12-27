import type { ServerResponse } from 'node:http'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../_lib/errors.js'
import type { ApiRequest, ApiResponse } from '../_lib/http.js'

const mocks = vi.hoisted(() => ({
  requireUserId: vi.fn(),
  requireRecentUserId: vi.fn(),
  deleteAccountForUser: vi.fn(),
  updateFinishedWorkoutForUser: vi.fn(),
  deleteFinishedWorkoutForUser: vi.fn(),
}))

vi.mock('../_lib/auth.js', () => ({ requireUserId: mocks.requireUserId, requireRecentUserId: mocks.requireRecentUserId }))
vi.mock('../_lib/accountDeletion.js', () => ({ deleteAccountForUser: mocks.deleteAccountForUser }))
vi.mock('../_lib/workoutProjection.js', () => ({
  updateFinishedWorkoutForUser: mocks.updateFinishedWorkoutForUser,
  deleteFinishedWorkoutForUser: mocks.deleteFinishedWorkoutForUser,
}))

import deleteHandler from '../delete-workout.js'
import updateHandler from '../update-workout.js'

function request(body: unknown): ApiRequest {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  } as ApiRequest
}

function captureResponse(): { res: ApiResponse; status: () => number; body: () => unknown } {
  let payload = ''
  const response = {
    statusCode: 0,
    setHeader() {},
    end(chunk?: string) { payload = chunk ?? '' },
  } as unknown as ServerResponse

  return {
    res: response,
    status: () => response.statusCode,
    body: () => JSON.parse(payload) as unknown,
  }
}

describe('workout mutation handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.requireUserId.mockResolvedValue('user-1')
  })

  it.each([
    ['materialized', updateHandler, mocks.updateFinishedWorkoutForUser],
    ['projection_pending', updateHandler, mocks.updateFinishedWorkoutForUser],
    ['deleted', deleteHandler, mocks.deleteFinishedWorkoutForUser],
    ['cleanup_pending', deleteHandler, mocks.deleteFinishedWorkoutForUser],
  ] as const)('returns the exact %s mutation status', async (status, handler, operation) => {
    operation.mockResolvedValue({ status })
    const captured = captureResponse()

    await handler(request({ workoutId: 'workout-1', label: 'Updated', exercises: [] }), captured.res)

    expect(captured.status()).toBe(200)
    expect(captured.body()).toEqual({ status })
  })

  it.each([
    [updateHandler, mocks.updateFinishedWorkoutForUser, 'Could not update the workout.'],
    [deleteHandler, mocks.deleteFinishedWorkoutForUser, 'Could not delete the workout.'],
  ] as const)('maps an unexpected mutation error to its sanitized 500 response', async (
    handler,
    operation,
    fallbackMessage,
  ) => {
    operation.mockRejectedValue(new Error('secret Admin SDK detail'))
    const captured = captureResponse()

    await handler(request({ workoutId: 'workout-1' }), captured.res)

    expect(captured.status()).toBe(500)
    expect(captured.body()).toEqual({ error: fallbackMessage })
  })

  it('preserves typed ApiError status and code', async () => {
    mocks.deleteFinishedWorkoutForUser.mockRejectedValue(new ApiError(409, 'Konflikt.', {
      code: 'workout_mismatch',
    }))
    const captured = captureResponse()

    await deleteHandler(request({ workoutId: 'workout-1' }), captured.res)

    expect(captured.status()).toBe(409)
    expect(captured.body()).toEqual({ error: 'Konflikt.', code: 'workout_mismatch' })
  })

  it('requires a signed-in user for import undo and forwards unfinished cleanup', async () => {
    const body = { undoImport: { importId: 'run-1', key: '2026-04-10|130' } }
    mocks.requireUserId.mockRejectedValueOnce(new ApiError(401, 'Missing token.'))
    const anonymous = captureResponse()
    await deleteHandler(request(body), anonymous.res)
    expect(anonymous.status()).toBe(401)
    expect(mocks.deleteFinishedWorkoutForUser).not.toHaveBeenCalled()

    mocks.deleteFinishedWorkoutForUser.mockResolvedValueOnce({ status: 'cleanup_pending' })
    const captured = captureResponse()
    await deleteHandler(request(body), captured.res)
    expect(captured.status()).toBe(200)
    expect(captured.body()).toEqual({ status: 'cleanup_pending' })
  })

  it('rejects mixed deletion requests and invalid import keys before any mutation', async () => {
    const undoImport = { importId: 'run-1', key: 'k' }
    for (const body of [
      { undoImport, deleteAccount: true }, { undoImport, workoutId: 'w' },
      { undoImport: null, deleteAccount: true }, { undoImport, operationId: 'operation' },
      { workoutId: 'w', deleteAccount: true },
      { undoImport: null }, { undoImport: { ...undoImport, userId: 'other' } },
      { undoImport: { importId: ' ', key: 'k' } }, { undoImport: { importId: 'r' } },
      { undoImport: { importId: 'r'.repeat(81), key: 'k' } }, { undoImport: { importId: 'r', key: 'k'.repeat(201) } },
    ]) {
      const captured = captureResponse()
      await deleteHandler(request(body), captured.res)
      expect(captured.status(), JSON.stringify(body)).toBe(400)
    }
    expect(mocks.deleteAccountForUser).not.toHaveBeenCalled()
    expect(mocks.deleteFinishedWorkoutForUser).not.toHaveBeenCalled()
  })

  it('deletes the account on the rewritten /api/delete-account body, with a recent sign-in only', async () => {
    mocks.requireRecentUserId.mockResolvedValue('user-1')
    mocks.deleteAccountForUser.mockResolvedValue(undefined)
    const captured = captureResponse()
    await deleteHandler(request({ deleteAccount: true }), captured.res)
    expect(captured.status()).toBe(200)
    expect(mocks.deleteAccountForUser).toHaveBeenCalledWith('user-1')
    expect(mocks.deleteFinishedWorkoutForUser).not.toHaveBeenCalled()

    mocks.requireRecentUserId.mockRejectedValue(new ApiError(403, 'Sign in again to delete your account.'))
    const stale = captureResponse()
    await deleteHandler(request({ deleteAccount: true }), stale.res)
    expect(stale.status()).toBe(403)
    expect(stale.body()).toEqual({ error: 'Sign in again to delete your account.' })
  })

  it('does not delete an account without an explicit boolean confirmation', async () => {
    mocks.requireUserId.mockResolvedValue('user-1')
    const captured = captureResponse()
    await deleteHandler(request({ deleteAccount: 'yes' }), captured.res)
    expect(captured.status()).toBe(400)
    expect(mocks.deleteAccountForUser).not.toHaveBeenCalled()
  })
})
