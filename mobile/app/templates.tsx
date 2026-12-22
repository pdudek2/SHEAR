import BottomNavigation from '../src/BottomNavigation'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Image, useWindowDimensions, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { HeaderScreen } from '../src/HeaderScreen'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaView } from 'react-native-safe-area-context'
import Svg, { Path } from 'react-native-svg'

import { usePlanTarget } from '../src/usePlanTarget'
import { useSessionRead } from '../src/useSessionRead'
import { Action, c } from '../src/CoachUi'
import { dayMinutes } from '../../src/shared/coachPreview'
import { planDayName } from '../../src/shared/planDay'
import { planCounts, dayCounts, planWeight } from '../../src/shared/planOverview'
import book from '../../src/assets/plans/book.webp'
import HistoryHeader from '../src/HistoryHeader'
import { deletePlanIfUnchanged, readTemplateFromServer, readTemplates, readExerciseMetadata, readUnits } from '../src/firebase'
import { inspectPlanForDelete, reconcilePlanAction, type PlanAction } from '../src/planDeleteFlow'
import { templateFingerprint } from '../../src/shared/templateFingerprint'
import { useLaunchRuntime } from '../src/launchRuntime'
import { useActiveRuntime, useAuthRuntime, useClosureRuntime } from '../src/runtime'
import { readStateForKey, startRead, type ReadState } from '../src/scopedRead'
import type { WorkoutTemplate } from '../src/workoutLaunch'
import { colors, primaryGradient } from '../src/theme'
import { showDialog } from '../src/dialog'
import { Icon as LineIcon } from '../src/icons'
import { BottomSheet } from '../src/BottomSheet'
import { PastePlanSheet } from '../src/PastePlanSheet'
import { useStarterPlan } from '../src/useStarterPlan'
import { starterPlanInput } from '../../src/shared/planImport'
import { planToText } from '../../src/shared/planText'

const STARTER = starterPlanInput()

export default function TemplatesScreen() {
  const { user } = useAuthRuntime()
  if (!user) return <SafeAreaView edges={['top']} style={styles.screen}><StatusBar style="light" /><Text style={styles.copy}>Restoring sign-in…</Text></SafeAreaView>
  return <Plans uid={user.uid} />
}

function Plans({ uid }: { uid: string }) {
  const router = useRouter()
  const { width, height } = useWindowDimensions()
  // Web confirms a saved plan with a toast; here the list shows it for a few seconds.
  const { saved } = useLocalSearchParams<{ saved?: string }>()
  useEffect(() => {
    if (saved !== '1') return
    const timer = setTimeout(() => router.setParams({ saved: undefined }), 4000)
    return () => clearTimeout(timer)
  }, [router, saved])
  const active = useActiveRuntime()
  const closure = useClosureRuntime()
  const launch = useLaunchRuntime()
  const [stored, setStored] = useState<{ key: string; state: ReadState<WorkoutTemplate[]> } | null>(null)
  const [readAttempt, setReadAttempt] = useState(0)
  const [expanded, setExpanded] = useState<{ uid: string; id: string | null }>({ uid, id: null })
  const [planAction, setPlanAction] = useState<PlanAction | null>(null)
  const [moreTarget, setMoreTarget] = useState<WorkoutTemplate | null>(null)
  const [pasting, setPasting] = useState(false)
  const unavailable = launch.state.status === 'unavailable'

  useFocusEffect(useCallback(() => startRead(() => readTemplates(uid), (state) => {
    setStored({ key: uid, state })
    if (state.status === 'ready') {
      setExpanded((current) => ({ uid, id: current.uid === uid && state.data.some((plan) => plan.id === current.id) ? current.id : null }))
      setPlanAction((current) => reconcilePlanAction(current, state.data, state.fromCache))
    }
  }), [uid, readAttempt, unavailable]))

  const state = readStateForKey(uid, stored)
  const plans = state.status === 'ready' ? state.data : []
  const { target, choose, units } = usePlanTarget(uid, plans)
  const { state: custom } = useSessionRead(uid, useCallback(() => readExerciseMetadata(uid), [uid]))
  const metadata = custom.status === 'ready' ? custom.data : []
  const featured = plans.find(p => p.id === target?.templateId)
  const [folded, fold] = useState(false)
  const [creating, create] = useState(false)
  const [preview, show] = useState<{ id: string; index: number } | null>(null)
  const selected = plans.find(p => p.id === preview?.id)
  const day = selected?.days[preview?.index ?? -1]
  const starting = launch.state.status === 'starting'
  const canStart = (active.state.status === 'empty' || active.state.status === 'ready') && closure.closure.status === 'ready' && launch.state.status === 'ready' && !planAction
  const feedback = ['retry', 'unavailable', 'corrupt'].includes(launch.state.status)
  const feedbackPlan = plans.find((plan) => plan.id === launch.state.selection?.templateId)
  const retryRead = () => setReadAttempt((value) => value + 1)
  const starter = useStarterPlan(uid, retryRead)
  const empty = state.status === 'ready' && !state.fromCache && plans.length === 0
  async function deleteConfirmed(id: string, name: string, baseline: string) {
    setPlanAction({ id, name, baseline, status: 'deleting' })
    try {
      await deletePlanIfUnchanged(uid, id, baseline)
      setPlanAction(null); retryRead()
    } catch {
      try {
        const current = await readTemplateFromServer(uid, id)
        if (!current) { setPlanAction(null); retryRead(); return }
        if (templateFingerprint(current) !== baseline) {
          setPlanAction({ id, name, baseline, status: 'error', error: 'Plan changed. Review it before deleting.' }); retryRead(); return
        }
      } catch { /* Keep the confirmed target for an explicit retry. */ }
      setPlanAction({ id, name, baseline, status: 'error', error: 'Could not delete plan. Check your connection and try again.' })
    }
  }
  async function askDelete(plan: WorkoutTemplate, retry = false) {
    if (planAction && !(retry && planAction.status === 'error' && planAction.id === plan.id)) return
    setPlanAction({ id: plan.id, name: plan.name, baseline: templateFingerprint(plan), status: 'checking' })
    try {
      const check = await inspectPlanForDelete(plan, planAction, retry, (id) => readTemplateFromServer(uid, id))
      if (check.kind === 'busy') return
      if (check.kind === 'absent') { setPlanAction(null); retryRead(); return }
      if (check.kind === 'changed') {
        setPlanAction({ id: plan.id, name: plan.name, baseline: templateFingerprint(plan), status: 'error', error: 'Plan changed. Review the latest version before deleting.' }); retryRead(); return
      }
      setPlanAction(null)
      showDialog('Delete plan?', `Delete “${check.current.name}”? This does not change an active workout.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete plan', style: 'destructive', onPress: () => { void deleteConfirmed(plan.id, check.current.name, check.baseline) } },
      ])
    } catch { setPlanAction({ id: plan.id, name: plan.name, baseline: templateFingerprint(plan), status: 'error', error: 'Could not check plan. Check your connection and try again.' }) }
  }
  const retryLaunch = () => {
    if (unavailable) { launch.dismissUnavailable(); retryRead() }
    else void launch.retry()
  }
  const launchFeedback = <View accessibilityRole="alert" style={styles.feedback}>
    <Text style={styles.copy}>{launch.state.message ?? 'Could not start the workout.'}</Text>
    {launch.state.status !== 'corrupt' && <Pressable accessibilityRole="button" onPress={retryLaunch} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>}
  </View>

  return <HeaderScreen>
    <HistoryHeader section="Plans" />
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: 32 }]}>
      {empty && <View style={c.row}><Action onPress={() => setPasting(true)}>Paste a plan</Action><Action onPress={() => create(true)}>New plan</Action></View>}
      {saved === '1' && <Text accessibilityLiveRegion="polite" style={styles.savedNotice}>Plan saved</Text>}
      {feedback && !feedbackPlan && launchFeedback}
      {launch.state.status === 'loading' && <Text style={styles.noticeCopy}>Checking workout start…</Text>}
      {state.status === 'loading' && <View style={[styles.status, styles.loading]}><ActivityIndicator color={colors.accent} /><Text style={styles.copy}>Loading plans…</Text></View>}
      {state.status === 'error' && <View accessibilityRole="alert" style={styles.status}><Text style={styles.statusTitle}>Could not load plans</Text><Text style={[styles.copy, styles.statusCopy]}>Check your connection and try again.</Text><Pressable accessibilityRole="button" onPress={retryRead} style={styles.readRetry}><Text style={styles.readRetryText}>Try again</Text></Pressable></View>}
      {state.status === 'ready' && state.fromCache && <View accessibilityRole="alert" style={styles.cache}><Text style={styles.copy}>{plans.length ? 'Showing plans saved on this device. Starting requires a connection.' : 'Could not confirm your saved plans. This device has no copy to check offline.'}</Text><Pressable accessibilityRole="button" onPress={retryRead} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable></View>}
      {empty && <View style={styles.empty}><Text accessibilityRole="header" style={styles.emptyTitle}>You have no plans yet</Text><Text style={styles.emptyCopy}>Paste the plan you already follow, start from ours, or build one. Start any day with one tap.</Text>
        <View style={styles.starter}><View style={styles.starterHead}><Text style={styles.starterLabel}>Starter plan</Text><Text style={styles.starterName}>{STARTER.name} · {STARTER.days.length} days</Text></View>
          {STARTER.days.map((day) => <View key={day.name} style={styles.starterDay}><Text style={styles.starterDayName}>{day.name}</Text><Text style={styles.starterExercises}>{day.exercises.map((exercise) => exercise.name).join(' · ')}</Text></View>)}
          <Pressable accessibilityRole="button" disabled={starter.saving} onPress={() => void starter.create()} style={[styles.starterUse, starter.saving && styles.disabled]}><Text style={styles.starterUseText}>{starter.saving ? 'Adding…' : 'Use the starter plan'}</Text></Pressable>
          {starter.error && <Text accessibilityRole="alert" style={styles.copy}>{starter.error}</Text>}
        </View></View>}
      {plans.length > 0 && [featured, undefined, ...plans.filter(p => p !== featured)].map((plan, position) => {
        if (!plan) return !position ? null : <View key="shelf" style={[c.row,styles.shelf]}>
          <Text style={c.note}>{featured ? 'Other plans' : 'Plans'}</Text>
          <Action onPress={() => create(true)}><LineIcon name="plus" size={18}/><Text style={c.body}>New plan</Text></Action>
        </View>
        const main = plan === featured
        const single = plan.days.length === 1
        const open = main ? !folded : expanded.uid === uid && expanded.id === plan.id
        const pending = starting && launch.state.selection?.templateId === plan.id
        const arrow = <Icon kind={open ? 'up' : 'down'} color={colors.muted}/>
        const visit = (index: number) => plan.days[index]!.exercises.length ? show({ id: plan.id, index }) : router.navigate(`/templates/${plan.id}/edit`)
        return <View key={plan.id} style={!main && c.line}>
          <View style={[c.row, main ? styles.hero : styles.book]}>
            {main && <Image accessible={false} source={book} resizeMode="stretch" style={[styles.art, { width, height: 157 }]}/>}
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: single ? undefined : open }} style={c.grow}
              onPress={() => single ? visit(0) : main ? fold(!folded) : setExpanded({ uid, id: open ? null : plan.id })}>
              {main && <View style={styles.inline}><Text style={c.label}>Active plan</Text>{!single && arrow}</View>}
              <View style={styles.inline}><Text style={main ? styles.big : styles.name}>{plan.name}</Text>{!single && !main && arrow}</View>
              <Text style={c.note}>{pending && single ? 'Starting…' : planCounts(plan)}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={'More actions for plan ' + plan.name} disabled={!!planAction}
              onPress={() => setMoreTarget(plan)} style={[c.action, styles.more, main && styles.heroMore]}><LineIcon name="more" size={21}/></Pressable>
          </View>
          {planAction?.id === plan.id && <View accessibilityRole="alert" style={styles.feedback}><Text style={styles.copy}>{planAction.status === 'checking' ? 'Checking plan…' : planAction.status === 'deleting' ? 'Deleting plan…' : planAction.error}</Text>{planAction.status === 'error' && <Pressable accessibilityRole="button" onPress={() => { void askDelete(plan, true) }} style={styles.retry}><Text style={styles.actionText}>Try again</Text></Pressable>}</View>}
          {feedback && feedbackPlan?.id === plan.id && launchFeedback}
          {!single && open && plan.days.map((row,i) => <Pressable accessibilityRole="button" key={row.id ?? i} style={[c.row, styles.slot]} onPress={() => visit(i)}>
            <View style={c.grow}><View style={styles.inline}><Text style={styles.name}>{row.name}</Text>
              {main && target?.dayIndex === i && <Text style={c.note}>Today</Text>}</View>
              <Text style={c.note}>{dayCounts(row.exercises.length, row.exercises.reduce((total,x) => total + x.sets,0))}</Text></View>
            <Text style={styles.name}>{pending && launch.state.selection?.dayIndex === i ? 'Starting…' : row.exercises.length
              ? <>{dayMinutes(row.exercises,metadata)} <Text style={c.note}>min</Text></> : 'Edit'}</Text><LineIcon name="chevron-right" size={16}/>
          </Pressable>)}
        </View>
      })}
      {!empty && starter.error && <Text accessibilityRole="alert" style={styles.copy}>{starter.error}</Text>}
    </ScrollView>
    {creating && <BottomSheet title="New plan" onClose={() => create(false)}>{dismiss => <>
      <Pressable accessibilityRole="button" style={[styles.sheetRow,c.line]} onPress={() => dismiss(() => router.navigate('/templates/new'))}><Text style={c.body}>Start from scratch</Text><LineIcon name="chevron-right"/></Pressable>
      <Pressable accessibilityRole="button" style={[styles.sheetRow,c.line]} onPress={() => dismiss(() => router.push({ pathname: '/coach', params: { mode: 'plan' } }))}><Text style={c.body}>Build with Coach</Text><LineIcon name="chevron-right"/></Pressable>
      <Pressable accessibilityRole="button" style={styles.sheetRow} onPress={() => dismiss(() => setPasting(true))}><Text style={c.body}>Paste a plan</Text><LineIcon name="chevron-right"/></Pressable>
      {!plans.some(p => p.name === STARTER.name) && <Action disabled={starter.saving} onPress={() => dismiss(() => void starter.create())}>Use the starter plan</Action>}
    </>}</BottomSheet>}
    {selected && day && preview && <BottomSheet title={planDayName(selected,preview.index)} onClose={() => show(null)}>{dismiss => <>
      <Text style={c.note}>{selected.days.length > 1 && selected.name + ' · '}{dayMinutes(day.exercises,metadata)} min</Text>
      <ScrollView style={{ maxHeight: Math.max(100, height * .82 - 252) }}>{day.exercises.map((r,i) => <View key={i} style={[c.row,c.line,styles.lift]}>
        <Text style={[c.grow,styles.liftName]}>{r.name}</Text><Text style={c.label}>{r.sets} × {r.targetReps}</Text>
        <Text style={[c.note,styles.load]}>{planWeight(r.targetWeight,units)}</Text>
      </View>)}</ScrollView>
      <View style={[c.row, { marginTop: 16 }]}><Action primary onPress={() => dismiss(() => { choose(selected,preview.index); router.navigate('/dashboard') })}>Open Today</Action></View>
      <Action disabled={!canStart} onPress={() => dismiss(() => void launch.start({ kind: 'template', selection: { templateId: selected.id, dayIndex: preview.index }, snapshot: selected }))}>Start workout</Action>
    </>}</BottomSheet>}
  {moreTarget && <BottomSheet title={moreTarget.name} onClose={() => setMoreTarget(null)}>
    {(close) => <><Pressable accessibilityRole="button" disabled={!!planAction} style={styles.sheetRow} onPress={() => close(() => router.navigate(`/templates/${moreTarget.id}/edit`))}><Text style={c.body}>Edit plan</Text><LineIcon name="pencil" size={16}/></Pressable><Pressable accessibilityRole="button" onPress={() => { const plan = moreTarget; close(() => void readUnits(uid).catch(() => 'kg' as const).then((units) => Share.share({ title: plan.name, message: planToText({ name: plan.name, days: plan.days }, units) }))) }} style={styles.sheetRow}>
      <Text style={styles.sheetRowText}>Share plan</Text><LineIcon name="share" size={16} />
    </Pressable><Pressable accessibilityRole="button" accessibilityLabel={`Delete plan ${moreTarget.name}`} disabled={!!planAction} onPress={() => close(() => void askDelete(moreTarget))} style={styles.sheetRow}>
      <Text style={styles.sheetRowQuiet}>Delete plan</Text><LineIcon name="trash" size={16} />
    </Pressable></>}
  </BottomSheet>}
  {pasting && <PastePlanSheet uid={uid} onClose={() => setPasting(false)} />}
  <BottomNavigation />
  </HeaderScreen>
}

function Icon({ kind, color }: { kind: 'up' | 'down' | 'edit'; color: string }) {
  const path = kind === 'up' ? 'm18 15-6-6-6 6' : kind === 'down' ? 'm6 9 6 6 6-6' : 'M4 20h4l11-11-4-4L4 16v4Zm9-13 4 4'
  return <Svg accessibilityElementsHidden width={15} height={15} viewBox="0 0 24 24"><Path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
}

const styles = StyleSheet.create({
  savedNotice: { color: colors.recovery, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 13, paddingTop: 12 },
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, paddingHorizontal: 16 },
  hero: { marginHorizontal: -16, paddingHorizontal: 16, minHeight: 157, paddingVertical: 24 },
  book: { minHeight: 79, paddingVertical: 12 },
  art: { position: 'absolute', top: 0, left: 0 },
  inline: { flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 4 },
  big: { ...c.title, fontSize: 33, lineHeight: 39, letterSpacing: -1.65, paddingVertical: 3, flexShrink: 1 },
  name: { color: colors.textStrong, fontSize: 19, fontFamily: 'InstrumentSans_600SemiBold', letterSpacing: -.55, flexShrink: 1 },
  more: { marginRight: -10 },
  heroMore: { alignSelf: 'flex-start' },
  shelf: { marginTop: 17, paddingTop: 10, borderTopWidth: 1, borderColor: colors.line },
  slot: { minHeight: 68, paddingVertical: 6 },
  lift: { minHeight: 55, paddingVertical: 8 },
  liftName: { ...c.label, fontSize: 17 },
  load: { minWidth: 64, textAlign: 'right' },
  starter: { marginTop: 20, paddingTop: 16, borderTopWidth: 1, borderTopColor: 'rgba(244,238,232,0.08)' }, starterHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, paddingBottom: 10 },
  starterLabel: { color: colors.muted, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 12 }, starterName: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15 },
  starterDay: { flexDirection: 'row', gap: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: 'rgba(244,238,232,0.075)' }, starterDayName: { width: 56, color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 13 }, starterExercises: { flex: 1, color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13, lineHeight: 19 },
  starterUse: { minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: 14, marginTop: 12, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(244,238,232,0.12)' }, starterUseText: { color: colors.text, fontFamily: 'InstrumentSans_700Bold', fontSize: 13 },
  sheetRowText: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 15.5 },
  sheetRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', minHeight: 50 }, sheetRowQuiet: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15.5 }, disabled: { opacity: 0.62 },
  
  copy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 22 },
  status: { alignItems: 'flex-start', paddingVertical: 24 }, loading: { alignItems: 'center', gap: 12 }, statusCopy: { lineHeight: 24, marginTop: 8 }, statusTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 18, lineHeight: 28 },
  readRetry: { minHeight: 45, minWidth: 192, marginTop: 24, paddingHorizontal: 16, borderRadius: 8, boxShadow: '0 12px 28px rgba(244, 238, 232, 0.12)', alignItems: 'center', justifyContent: 'center', backgroundColor: '#d9cfc2', experimental_backgroundImage: primaryGradient }, readRetryText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_700Bold', fontSize: 14 },
  retry: { minHeight: 44, justifyContent: 'center' }, actionText: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 13 },
  cache: { gap: 4, paddingVertical: 16 }, feedback: { gap: 4, paddingBottom: 16, paddingTop: 12 },
  activeCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12.5, lineHeight: 18, marginTop: 16 }, noticeCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12.5, marginTop: 12 },
  empty: { paddingVertical: 16, marginTop: 4 }, emptyTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 20, lineHeight: 26 }, emptyCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14.08, lineHeight: 21.8, marginTop: 10.4 },
})
