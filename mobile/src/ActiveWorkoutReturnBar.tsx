import type { NavigationExit } from './BottomNavigation'
import { useEffect, useState } from 'react'
import { AppState, Pressable, StyleSheet, Text } from 'react-native'
import { useIsFocused, usePathname, useRouter } from 'expo-router'

import { restClock } from '../../src/shared/workoutDisplay'
import { formatElapsed } from './session'
import { useActiveRuntime, useOptionalClosureRuntime } from './runtime'
import { Icon } from './icons'
import { useRest } from './restClock'
import { RestFill } from './RestFill'
import { useRestClock } from './useRestClock'
import { colors } from './theme'
import { pendingFinish } from './trainFit'

export function useElapsed(startedAt: number | undefined) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (startedAt === undefined) return
    const interval = setInterval(() => setNow(Date.now()), 1_000)
    const lifecycle = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') setNow(Date.now())
    })
    return () => { clearInterval(interval); lifecycle.remove() }
  }, [startedAt])
  return startedAt === undefined ? '' : formatElapsed(startedAt, now)
}

export function useReturnBar() {
  const { state } = useActiveRuntime()
  // Signed out, the closure provider is gone while the screens below Profile still render once.
  const closure = useOptionalClosureRuntime()
  const pathname = usePathname()
  if (!closure) return { session: null, visible: false, pending: null }
  const finish = pendingFinish(closure.closure)
  const session = state.status === 'ready' ? state.session : null
  const justFinished = session && closure.completed
    && (closure.completed.action === 'finish' ? closure.completed.workoutId : closure.completed.sessionId) === session.sessionId
  // Without the session a failed closure has no other way back to the workout screen, where it is resolved.
  const unresolved = closure.closure.status !== 'ready' && closure.closure.status !== 'loading'
  // Train's dock returns to the workout instead.
  const hidden = justFinished || pathname === '/' || ((session || finish) && pathname === '/dashboard') || (!session && !unresolved)
  const pending = finish && {
    label: closure.preview?.id === finish.sessionId ? closure.preview.label : null,
    action: finish.action,
    retry: finish.retry ? closure.retry : null,
  }
  return { session: justFinished || pending ? null : session, visible: !hidden, pending }
}

// The running workout as one row: name, time and the rest left, the whole row returns. Its top edge is the rest line.
export default function ActiveWorkoutReturnBar({ onRequestExit, top = false, divided = false }: { onRequestExit?: NavigationExit; top?: boolean; divided?: boolean } = {}) {
  const { session, visible, pending } = useReturnBar()
  const router = useRouter()
  const isFocused = useIsFocused()
  const current = useRest()
  const timer = session && current?.sessionId === session.sessionId ? current : null
  const now = useRestClock(timer, visible && isFocused && !!session, 1_000)
  const clock = timer && restClock(timer, now)
  const rest = clock?.finished ? null : timer
  const elapsed = session ? formatElapsed(session.startedAt, now) : ''
  if (!visible) return null
  const back = () => {
    router.dismissTo('/')
    void pending?.retry?.()
  }
  const label = pending ? pending.label || 'Workout' : session ? session.label?.trim() || 'Workout' : 'Workout needs attention'
  const action = pending?.action ?? (session ? 'Resume' : 'Review workout')
  const description = session ? `Return to workout, ${label}, ${elapsed}${rest ? `, rest ${clock!.text}` : ''}` : `${action}, ${label}`
  return <Pressable accessibilityRole="button" accessibilityLabel={description}
    onPress={() => onRequestExit ? onRequestExit(back) : back()}
    style={({ pressed }) => [styles.row, (divided || top) && styles.divided, top && styles.rowTop, pressed && styles.pressed]}>
    {rest && <RestFill startedAt={rest.startedAt} totalSec={rest.totalSec} style={styles.restLine} />}
    <Text numberOfLines={1} style={styles.title}>{label}{session && <Text style={styles.meta}>  {elapsed}{rest ? ` · rest ${clock!.text}` : ''}</Text>}</Text>
    <Text style={styles.returnText}>{action}</Text>
    <Icon name="chevron-right" size={16} color={colors.text} />
  </Pressable>
}

const styles = StyleSheet.create({
  row: { backgroundColor: colors.surfaceRaised, alignItems: 'center', flexDirection: 'row', gap: 6, height: 52, paddingHorizontal: 16 },
  rowTop: { backgroundColor: colors.surface },
  divided: { borderTopColor: colors.line, borderTopWidth: StyleSheet.hairlineWidth },
  restLine: { backgroundColor: colors.seam, height: 2, left: 0, position: 'absolute', top: -1, width: '100%' },
  title: { color: colors.textStrong, flex: 1, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14.5 },
  meta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontVariant: ['tabular-nums'] },
  returnText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14.5 },
  pressed: { opacity: 0.7 },
})
