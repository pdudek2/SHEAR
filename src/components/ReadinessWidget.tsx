import { useCallback, useEffect, useRef } from 'react'
import { useAuthStore } from '../store/authStore'
import { getReadiness, todayKey, type ReadinessEntry } from '../lib/readinessService'
import type { DataState } from '../types/dataState'

// Today's check-in has no entry in the UI now; one saved by an older app still loads here for the plan.
export default function ReadinessWidget({ onStateChange }: { onStateChange: (state: DataState<ReadinessEntry | null>) => void }) {
  const { user } = useAuthStore()
  const mountedRef = useRef(false)
  const requestIdRef = useRef(0)
  const requestedKeyRef = useRef('')
  const inFlightKeyRef = useRef('')

  const loadReadiness = useCallback((uid: string, date: string) => {
    const key = `${uid}:${date}`
    if (inFlightKeyRef.current === key) return

    const requestId = ++requestIdRef.current
    inFlightKeyRef.current = key
    getReadiness(uid, date)
      .then((data) => {
        if (!mountedRef.current || requestId !== requestIdRef.current) return
        onStateChange({ status: 'success', data })
      })
      .catch((error: unknown) => {
        if (!mountedRef.current || requestId !== requestIdRef.current) return
        console.error('[ReadinessWidget] load failed', error)
        onStateChange({ status: 'error', error })
      })
      .finally(() => {
        if (requestId === requestIdRef.current) inFlightKeyRef.current = ''
      })
  }, [onStateChange])

  useEffect(() => {
    if (!user) return
    mountedRef.current = true

    const requestCurrentDay = (reload: boolean) => {
      const date = todayKey()
      const key = `${user.uid}:${date}`
      if (requestedKeyRef.current === key) return
      requestedKeyRef.current = key
      if (reload) onStateChange({ status: 'loading' })
      loadReadiness(user.uid, date)
    }

    requestCurrentDay(false)

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') requestCurrentDay(true)
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      mountedRef.current = false
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [loadReadiness, onStateChange, user])

  return null
}
