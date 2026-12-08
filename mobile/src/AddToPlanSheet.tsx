import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { useNavigation, useRouter, type Href } from 'expo-router'
import { planDayId, planDayName } from '../../src/shared/planDay'
import { exerciseSummary } from '../../src/shared/workoutDisplay'
import { BottomSheet } from './BottomSheet'
import { addToPlanSteps } from './navigation'
import { addToPlanChoices } from './planEditor'
import { readTemplates } from './firebase'
import type { WorkoutTemplate } from './workoutLaunch'
import { colors } from './theme'

export function AddToPlanSheet({ uid, exercise, onClose }: { uid: string; exercise: { exerciseId: string; name: string; source: 'global' | 'user' }; onClose: () => void }) {
  const router = useRouter()
  const navigation = useNavigation()
  const [plans, setPlans] = useState<WorkoutTemplate[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // The sheet closes before the editor opens; a second tap meanwhile must not open another.
  const chosen = useRef(false)

  useEffect(() => {
    let live = true
    readTemplates(uid).then((result) => { if (!live) return; const confirmed = addToPlanChoices(result); if (confirmed) setPlans(confirmed); else setFailed(true) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [uid, attempt])

  return <BottomSheet title="Add to plan" onClose={onClose}>{(close) => {
    const open = (go: () => void) => {
      if (chosen.current) return
      chosen.current = true
      close(() => {
        for (const { kind, href } of addToPlanSteps(navigation.getState()?.routes.map((route) => route.name) ?? [], `/exercises/${exercise.source}/${encodeURIComponent(exercise.exerciseId)}`)) router[kind](href as Href)
        go()
      })
    }
    return <>
      {failed && <View accessibilityRole="alert" style={styles.feedback}><Text style={styles.copy}>Could not load your plans.</Text><Pressable accessibilityRole="button" onPress={() => { setFailed(false); setAttempt((value) => value + 1) }} style={styles.retry}><Text style={styles.retryText}>Try again</Text></Pressable></View>}
      {!plans && !failed && <ActivityIndicator color={colors.accent} style={styles.loading} />}
      {plans?.length === 0 && <Pressable accessibilityRole="button" onPress={() => open(() => router.navigate('/templates/new'))} style={styles.day}><Text style={styles.dayName}>New plan</Text></Pressable>}
      {plans?.map((plan) => <View key={plan.id} accessibilityLabel={plan.name} style={styles.plan}>
        <Text accessibilityRole="header" style={styles.planName}>{plan.name}</Text>
        {plan.days.map((day, index) => {
          const name = planDayName(plan, index)
          const inDay = day.exercises.some((row) => row.exerciseId === exercise.exerciseId && row.exerciseSource === exercise.source)
          return <Pressable key={index} accessibilityRole="button" accessibilityLabel={`Add to ${name} from plan ${plan.name}`} accessibilityState={{ disabled: inDay }} disabled={inDay}
            onPress={() => open(() => router.navigate({ pathname: '/templates/[id]/edit', params: { id: plan.id, addId: exercise.exerciseId, addSource: exercise.source, addName: exercise.name, addDay: planDayId(day, index) } }))}
            style={({ pressed }) => [styles.day, inDay && styles.disabled, pressed && styles.pressed]}>
            <Text style={styles.dayName}>{name}</Text>
            <Text numberOfLines={1} style={styles.daySummary}>{inDay ? 'Already in this day' : exerciseSummary(day.exercises.map((row) => row.name))}</Text>
          </Pressable>
        })}
      </View>)}
    </>
  }}</BottomSheet>
}

const styles = StyleSheet.create({
  loading: { paddingVertical: 24 },
  feedback: { gap: 4, paddingBottom: 8 }, copy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 21 },
  retry: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' }, retryText: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 13 },
  plan: { paddingBottom: 8 }, planName: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 13, paddingTop: 8, paddingBottom: 2 },
  day: { minHeight: 56, justifyContent: 'center', gap: 2, paddingVertical: 8 },
  dayName: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15.5 }, daySummary: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 },
  disabled: { opacity: 0.55 }, pressed: { opacity: 0.6 },
})
