import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { AppState } from 'react-native'
import { readGeneration, readStateForKey, retainMountedRead, startRead, type ReadResult, type ScopedReadEntry } from './scopedRead'

// `remember` keeps the last result for the next visit. The key must include the uid.
// `keepWhileRefreshing` is opt-in for read-only display data only.
export function useSessionRead<T>(
  key: string, load: () => Promise<ReadResult<T>>, enabled = true,
  { remember = false, keepWhileRefreshing = false, refreshOnWrite = false, onReady }: {
    remember?: boolean; keepWhileRefreshing?: boolean; refreshOnWrite?: boolean; onReady?: () => void
  } = {},
) {
  const [result, setResult] = useState<ScopedReadEntry<T> | null>(null)
  const [attempt, setAttempt] = useState(0)
  useFocusEffect(useCallback(() => {
    if (!enabled) return
    const scope = String(readGeneration())
    const dispose = startRead(load, (state) => {
      setResult((held) => (keepWhileRefreshing ? retainMountedRead(held, key, state, scope) : { key, state, scope }))
      if (state.status === 'ready') onReady?.()
    }, remember ? key : undefined, { refreshOnWrite })
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setAttempt((n) => n + 1)
    })
    return () => { dispose(); subscription.remove() }
  }, [key, load, attempt, enabled, remember, keepWhileRefreshing, refreshOnWrite, onReady]))
  return {
    state: readStateForKey(key, result, remember ? key : undefined),
    refreshing: !result || result.key !== key || result.refreshing === true,
    retry: () => setAttempt((n) => n + 1),
  }
}
