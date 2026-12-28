import { useSyncExternalStore } from 'react'
import { AccessibilityInfo } from 'react-native'
import { createReduceMotionStore } from './reduceMotionStore'

const store = createReduceMotionStore({
  read: () => AccessibilityInfo.isReduceMotionEnabled(),
  subscribe: (onChange) => {
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', onChange)
    return () => subscription.remove()
  },
})

store.start()

export function getReduceMotion(): boolean | null {
  return store.getSnapshot()
}

export function readReduceMotion(): Promise<boolean> {
  return store.read()
}

export function useReduceMotion(): boolean | null {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}
