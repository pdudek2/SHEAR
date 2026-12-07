import { StrictMode } from 'react'
import { act, render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReadinessEntry } from '../../lib/readinessService'
import ReadinessWidget from '../../components/ReadinessWidget'

const mocks = vi.hoisted(() => ({
  currentDate: '2026-07-12',
  currentUser: { uid: 'user-1' },
  getReadiness: vi.fn(),
}))

vi.mock('../../store/authStore', () => {
  const useAuthStore = Object.assign(
    () => ({ user: mocks.currentUser }),
    { getState: () => ({ user: mocks.currentUser }) },
  )
  return { useAuthStore }
})

vi.mock('../../lib/readinessService', () => ({
  todayKey: () => mocks.currentDate,
  getReadiness: mocks.getReadiness,
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

function entry(date: string, sleep = 4, userId = 'user-1'): ReadinessEntry {
  return {
    userId,
    date,
    sleep,
    mood: 4,
    soreness: 2,
    createdAt: 123,
  }
}

describe('ReadinessWidget data states', () => {
  beforeEach(() => {
    mocks.currentDate = '2026-07-12'
    mocks.currentUser = { uid: 'user-1' }
    mocks.getReadiness.mockReset()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  })

  it('performs one initial read in StrictMode, reports it and renders nothing', async () => {
    const onStateChange = vi.fn()
    const request = deferred<ReadinessEntry | null>()
    mocks.getReadiness.mockReturnValueOnce(request.promise)

    const { container } = render(<StrictMode><ReadinessWidget onStateChange={onStateChange} /></StrictMode>)

    await waitFor(() => expect(mocks.getReadiness).toHaveBeenCalledTimes(1))
    await act(async () => request.resolve(entry('2026-07-12')))
    expect(onStateChange).toHaveBeenLastCalledWith({ status: 'success', data: entry('2026-07-12') })
    expect(container).toBeEmptyDOMElement()
  })

  it('reports a failed read as an error', async () => {
    const onStateChange = vi.fn()
    const failure = new Error('offline')
    mocks.getReadiness.mockRejectedValueOnce(failure)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    render(<ReadinessWidget onStateChange={onStateChange} />)

    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ status: 'error', error: failure }))
    expect(consoleError).toHaveBeenCalledWith('[ReadinessWidget] load failed', failure)
    consoleError.mockRestore()
  })

  it('does not refetch on the same day and reads exactly once after the day changes', async () => {
    const onStateChange = vi.fn()
    mocks.getReadiness.mockImplementation(
      (_uid: string, date: string) => Promise.resolve(entry(date)),
    )

    render(<StrictMode><ReadinessWidget onStateChange={onStateChange} /></StrictMode>)
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ status: 'success', data: entry('2026-07-12') }))

    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(mocks.getReadiness).toHaveBeenCalledTimes(1)

    mocks.currentDate = '2026-07-13'
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ status: 'success', data: entry('2026-07-13') }))
    expect(mocks.getReadiness).toHaveBeenCalledTimes(2)
    expect(mocks.getReadiness).toHaveBeenLastCalledWith('user-1', '2026-07-13')
  })

  it('ignores a late response from the previous day', async () => {
    const onStateChange = vi.fn()
    const oldDay = deferred<ReadinessEntry | null>()
    const newDay = deferred<ReadinessEntry | null>()
    mocks.getReadiness
      .mockReturnValueOnce(oldDay.promise)
      .mockReturnValueOnce(newDay.promise)

    render(<ReadinessWidget onStateChange={onStateChange} />)
    await waitFor(() => expect(mocks.getReadiness).toHaveBeenCalledTimes(1))

    mocks.currentDate = '2026-07-13'
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(mocks.getReadiness).toHaveBeenCalledTimes(2))

    await act(async () => newDay.resolve(entry('2026-07-13', 5)))
    await act(async () => oldDay.resolve(entry('2026-07-12', 1)))
    expect(onStateChange).toHaveBeenLastCalledWith({ status: 'success', data: entry('2026-07-13', 5) })
  })

  it('does not log a load rejection after unmount', async () => {
    const request = deferred<ReadinessEntry | null>()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.getReadiness.mockReturnValueOnce(request.promise)

    const { unmount } = render(<ReadinessWidget onStateChange={vi.fn()} />)
    unmount()
    await act(async () => request.reject(new Error('offline')))

    expect(consoleError).not.toHaveBeenCalled()
    consoleError.mockRestore()
  })
})
