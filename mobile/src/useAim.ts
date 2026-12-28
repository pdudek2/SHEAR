import { useCallback, useEffect, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'

export function useScreenActive() {
  const [active, setActive] = useState(false)
  useFocusEffect(useCallback(() => {
    setActive(true)
    return () => setActive(false)
  }, []))
  return active
}

// Lights a tab from the touch on, before what it opens has rendered; a finger lifted elsewhere gives the light back.
// `open` returns true when its screen is leaving: the light then stays until that screen is gone, or `current` gets there.
export function useAim<T extends string>(active: boolean, current?: T) {
  const [aim, setAim] = useState<T | null>(null)
  const leaving = useRef(false)
  if (aim !== null && (!active || aim === current)) setAim(null)
  useEffect(() => { leaving.current = false }, [active, current])
  const target = (value: T, open: () => boolean) => ({
    onPressIn: () => setAim(value),
    onPressOut: () => { if (!leaving.current) setAim((now) => now === value ? null : now) },
    onPress: () => {
      leaving.current = open()
      setAim(leaving.current ? value : null)
    },
  })
  return { aim, target }
}
