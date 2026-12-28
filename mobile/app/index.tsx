import { SelectOnFocusInput } from '../src/SelectOnFocusInput'
import sessionLight from '../../src/assets/session/light.webp'
import { SetProgress } from '../src/SetProgress'
import { useOptionalLaunchRuntime } from '../src/launchRuntime'
import BottomNavigation from '../src/BottomNavigation'
import { KeyboardLift } from '../src/KeyboardLift'
import { extendRest, getRest, setRest, useRest, type Rest } from '../src/restClock'
import { RestFill } from '../src/RestFill'
import { useRestClock } from '../src/useRestClock'
import { boxIn, Moving, SetMotionContext, SetRows, SetTick, statusIn, useStepNudge, type SetMotion, type Stepped } from '../src/setMotion'
import { setLogged } from '../src/haptics'
import Reanimated, { LayoutAnimationConfig } from 'react-native-reanimated'
import { EntryScreen, EntryButton, entry } from '../src/EntryScreen'
import { useKeyboardState } from 'react-native-keyboard-controller'
import { StatusBar } from 'expo-status-bar'
import { useFocusEffect, useIsFocused, useRouter } from 'expo-router'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Linking,
  Image,
  Animated,
  Easing,
  ActivityIndicator,
  AppState,
  Keyboard,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  Vibration,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Circle, Path } from 'react-native-svg'

import { exercises as exerciseCatalog } from '../../data/exercises'
import { EXERCISE_CATEGORY_LABELS } from '../../src/lib/exerciseLabels'
import {
  displayWeightDeltaToKg,
} from '../../src/shared/weightUnits'
import { login, logout, readExerciseHistory, register, sendPasswordReset, readExerciseMetadata, readReadiness, readRecentWorkouts, readTemplateBestSet, readTemplates, type AuthUser } from '../src/firebase'
import { recentExercisePicks } from '../../src/shared/recentExercises'
import { getStaleSessionAgeLabel, type SessionVisit } from '../../src/shared/sessionDuration'
import {
  formatSessionLength,
  type ActiveWorkout,
  type ExerciseSource,
  type Units,
  type WorkoutExercise,
} from '../src/session'
import { TODAY_MOTION } from '../../src/shared/motion'
import { workoutScrollTarget } from '../../src/shared/workoutViewport'
import { useSessionRead } from '../src/useSessionRead'
import { addedSetReveal, entryDestination, finishTransitionView, offsetAfterLayout, rowHiddenAfterReveal, workoutVisit, type WorkoutPicker } from '../src/trainFit'
import { WorkoutResultSkeleton } from '../src/WorkoutResultSkeleton'
import { getReduceMotion, readReduceMotion, useReduceMotion } from '../src/useReduceMotion'
import { hasRejectedSetValue, type EditTarget } from '../src/activeSessionController'
import { emptySessionView, type ClosureChoice, type ClosureState } from '../src/workoutClosure'
import { startPlan, unloggedAtStart } from '../src/startFacts'
import { groupHistory, groupReference, historyAction, historyReference, type ExerciseHistory, type ReadState } from '../src/scopedRead'
import { exerciseHasEnteredSets, MAX_SESSION_EXERCISES, setDoneError } from '../src/setMutations'
import {
  reconcileSetInputSubmissions,
  setInputToStoredValue,
  storedValueToSetInput,
} from '../src/setInput'
import { getAuthErrorMessage } from '../../src/shared/authErrors'
import { backLabel, backTarget, bestSet, templateStartWeight, removeSetMessage, exerciseTargetLabel, focusExerciseIndex, planPositions, nextGroupMember, latestLoggedAt, panelSetIndex, reconcileRest, restAfterSet, restClock, restJustEnded, resumedRest, roundRows, sessionBlocks, setPairLabel, setPairSpokenLabel, type RestCheck, setPanelLine, setPanelRestLabel, upNextQueue, WORKOUT_LABELS } from '../../src/shared/workoutDisplay'
import { catalogueMeta, sessionRoles } from '../../src/shared/nextSessionRecommendation'
import { groupRestSec } from '../../src/shared/compression'
import { loggableSetCount } from '../../src/shared/workoutLimits'
import { acceptSetInput, firstUnweightedOpenSet, lastSessionBest, needsWeightConfirm, weightSlip } from '../../src/shared/setInput'
import { kgToDisplayWeight, weightStep } from '../../src/shared/weightUnits'
import { useActiveRuntime, useAuthRuntime, useClosureRuntime } from '../src/runtime'
import ExercisePicker from '../src/ExercisePicker'
import { buildProgression, planTarget, sessionHint, type ProgressionInput } from '../../src/shared/progression'
import { computeReadinessScore, todayKey } from '../../src/shared/readiness'
import { colors, primaryGradient, fieldColors } from '../src/theme'
import { showDialog } from '../src/dialog'
import HistoryHeader from '../src/HistoryHeader'
import { HeaderScreen } from '../src/HeaderScreen'
import { takeAccountDeletedNotice } from '../src/accountData'
import { SessionCut, useUserExerciseMeta } from '../src/SessionCut'
import { SessionTimeLine } from '../src/TimeControl'
import { requestCut, useCutRequest } from '../src/cutRequest'
import { BottomSheet } from '../src/BottomSheet'
import { TodayList } from '../src/TrainList'
import type { TemplateExercise } from '../src/workoutLaunch'
import { planDayIndex, planDayName } from '../../src/shared/planDay'
import { pluralize } from '../../src/lib/pluralize'
import { BrandMark, Icon } from '../src/icons'
import { revealApp } from '../src/splash'

function ActionButton({ label, onPress, secondary = false, disabled = false }: {
  label: string
  onPress: () => void
  secondary?: boolean
  disabled?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        secondary ? styles.buttonSecondary : styles.buttonPrimary,
        disabled && styles.buttonDisabled,
        pressed && !disabled && styles.buttonPressed,
      ]}
    >
      <Text style={[styles.buttonText, secondary && styles.buttonSecondaryText]}>{label}</Text>
    </Pressable>
  )
}

function LoginForm() {
  const router = useRouter()
  const passwordInput = useRef<TextInput>(null)
  // Same screen as web's sign-in and register pages; most invited testers have no account yet.
  const [mode, setMode] = useState<'signin' | 'register'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [visible, setVisible] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [notice, setNotice] = useState(() => (takeAccountDeletedNotice() ? 'Your account has been deleted.' : ''))
  const [error, setError] = useState<{ field: 'email' | 'password'; message: string } | null>(null)
  const [focusedField, setFocusedField] = useState<'email' | 'password' | null>(null)

  const submit = async () => {
    if (busy || resetting) return
    if (!email.trim() || !password) {
      setError({ field: !email.trim() ? 'email' : 'password', message: 'Enter your email and password.' })
      return
    }
    if (mode === 'register' && password.length < 6) {
      setError({ field: 'password', message: 'Use at least 6 characters.' })
      return
    }
    setBusy(true)
    setError(null)
    setNotice('')
    try {
      // Train sends an account without a profile to onboarding.
      if (mode === 'register') await register(email, password)
      else await login(email, password)
      router.replace('/dashboard')
    } catch (cause) {
      const weak = typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'auth/weak-password'
      setError({ field: mode === 'register' && !weak ? 'email' : 'password', message: getAuthErrorMessage(cause, mode === 'register' ? 'register' : 'login') })
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    if (busy || resetting) return
    setNotice('')
    if (!email.trim()) {
      setError({ field: 'email', message: 'Enter your email and we will send a password reset link.' })
      return
    }
    setResetting(true)
    setError(null)
    try {
      await sendPasswordReset(email)
      setNotice('If an account exists, we have sent a password reset link.')
    } catch {
      setError({ field: 'email', message: 'Could not send the link. Check your email and try again.' })
    } finally {
      setResetting(false)
    }
  }

  const switchMode = useCallback(() => {
    Keyboard.dismiss()
    setVisible(false)
    setMode((current) => (current === 'signin' ? 'register' : 'signin'))
    setError(null)
    setNotice('')
  }, [])

  const signup = mode === 'register'
  const locked = busy || resetting
  useFocusEffect(useCallback(() => {
    if (!signup) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!locked) switchMode()
      return true
    })
    return () => back.remove()
  }, [signup, locked, switchMode]))

  return <EntryScreen title={signup ? 'Create account' : 'Welcome back'} login={!signup}>
    <Text style={entry.label}>Email</Text>
    <View style={[entry.field, focusedField === 'email' && entry.focus]}>
      <TextInput
        accessibilityLabel="Email"
        autoCapitalize="none"
        autoComplete="email"
        inputMode="email"
        keyboardType="email-address"
        onChangeText={(value) => { setEmail(value); setNotice(''); if (error?.field === 'email') setError(null) }}
        onBlur={() => setFocusedField(null)}
        onFocus={() => setFocusedField('email')}
        placeholderTextColor={colors.mutedSoft}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordInput.current?.focus()}
        {...fieldColors}
        style={entry.input}
        value={email}
      />
    </View>
    {error?.field === 'email' && <Text accessibilityLiveRegion="polite" style={entry.error}>{error.message}</Text>}
    <View style={styles.passwordRow}>
      <Text style={entry.label}>Password</Text>
      {signup ? <Text style={entry.hint}>6+ characters</Text> :
        <Pressable accessibilityRole="button" disabled={locked} onPress={reset} style={[entry.tap, styles.forgot]}>
          <Text style={[entry.hint, styles.reset]}>{resetting ? 'Sending…' : 'Forgot password?'}</Text>
        </Pressable>}
    </View>
    <View style={[entry.field, focusedField === 'password' && entry.focus]}>
      <TextInput
        accessibilityLabel="Password"
        ref={passwordInput}
        autoCapitalize="none"
        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
        onChangeText={(value) => { setPassword(value); if (error?.field === 'password') setError(null) }}
        onBlur={() => setFocusedField(null)}
        onFocus={() => setFocusedField('password')}
        onSubmitEditing={() => void submit()}
        placeholderTextColor={colors.mutedSoft}
        returnKeyType="done"
        {...fieldColors}
        secureTextEntry={!visible}
        style={entry.input}
        value={password}
      />
      <Pressable accessibilityRole="button" accessibilityLabel={visible ? 'Hide password' : 'Show password'}
        style={styles.eye} onPress={() => setVisible(!visible)}>
        <Icon name={visible ? 'eye-off' : 'eye'} size={21} color={colors.secondary} />
      </Pressable>
    </View>
    {error?.field === 'password' && <Text accessibilityLiveRegion="polite" style={entry.error}>{error.message}</Text>}
    {signup && <Text style={[entry.hint, styles.legal]}>See how we use your data in our{' '}
      <Text accessibilityRole="link" onPress={() => void Linking.openURL('https://getshear.vercel.app/privacy').catch(() => undefined)} style={styles.policy}>Privacy policy</Text>.</Text>}
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.loginNotice}>{notice}</Text>}
    <View style={styles.submit}>
      <EntryButton busy={locked} onPress={submit}
        label={signup ? busy ? 'Creating account…' : 'Create account' : busy ? 'Signing in…' : 'Sign in'} />
    </View>
    <View style={styles.authAlt}>
      <Text style={[entry.label, styles.altText]}>{signup ? 'Already have an account?' : 'New to SHEAR?'}</Text>
      <Pressable accessibilityRole="button" disabled={locked} onPress={switchMode} style={entry.tap}>
        <Text style={entry.link}>{signup ? 'Sign in' : 'Create account'}</Text>
      </Pressable>
    </View>
  </EntryScreen>
}

function Elapsed({ session }: { session: ActiveWorkout }) {
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1_000)
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(Date.now())
    })
    return () => {
      clearInterval(interval)
      subscription.remove()
    }
  }, [session.startedAt])

  return <>{formatSessionLength(session.startedAt, now)}</>
}

function SetValueInput({ value, units, field, label, unit, rejectedEdit, stepped, inputRef, onChange }: {
  value: string
  units: Units
  field: 'weight' | 'reps'
  label: string
  unit: string
  rejectedEdit: object | null
  stepped: Stepped
  inputRef?: React.Ref<TextInput>
  onChange: (value: string) => void
}) {
  const displayed = storedValueToSetInput(value, field, units)
  const nudge = useStepNudge(value, stepped)
  const [text, setText] = useState(displayed)
  const [typing, setTyping] = useState(false)
  const focused = useRef(false)
  const pendingSubmissions = useRef<string[]>([])
  const inputUnits = useRef(units)
  useEffect(() => {
    if (inputUnits.current !== units) {
      inputUnits.current = units
      focused.current = false
      pendingSubmissions.current = []
      setText(displayed)
      return
    }
    const reconciliation = reconcileSetInputSubmissions(pendingSubmissions.current, value, rejectedEdit !== null, focused.current)
    pendingSubmissions.current = reconciliation.pending
    if (!reconciliation.keepText || (!focused.current && reconciliation.pending.length === 0)) {
      setText(displayed)
    }
  }, [displayed, value, rejectedEdit, units])
  return <><Reanimated.View style={[styles.panelInputBox, nudge]}><SelectOnFocusInput
    ref={inputRef}
    accessibilityLabel={label}
    inputMode={field === 'weight' ? 'decimal' : 'numeric'}
    keyboardType={field === 'weight' ? 'decimal-pad' : 'number-pad'}
    onBlur={() => {
      focused.current = false
      setTyping(false)
      if (rejectedEdit) pendingSubmissions.current = []
      if (pendingSubmissions.current.length === 0) setText(displayed)
    }}
    onChangeText={(next) => {
      // A refused keystroke leaves the state untouched, so TextInput puts the previous text back.
      if (!acceptSetInput(next, text, field, units)) return
      stepped.current = 0
      setText(next)
      const canonical = setInputToStoredValue(next, field, units)
      pendingSubmissions.current.push(canonical)
      onChange(canonical)
    }}
    onFocus={() => {
      focused.current = true
      setTyping(true)
    }}
    placeholder={field === 'weight' ? '–' : '0'}
    placeholderTextColor={colors.mutedSoft}
    {...fieldColors}
    style={styles.panelInput}
    value={text}
  /></Reanimated.View><Text style={[styles.panelUnit, typing && styles.panelUnitTyping]}>{unit}</Text></>
}

interface EditingActions {
  updateSet(exerciseId: string, setId: string, field: 'weight' | 'reps', value: string): void
  adjustSet(exerciseId: string, setId: string, field: 'weight' | 'reps', delta: number): void
  applyOverload(exerciseId: string, values: { weight?: number; reps?: number }): void
  prefillSets(exerciseId: string, weightKg: number, reps: number): void
  prefillWeights(exerciseId: string, weightKg: number): void
  setDone(exerciseId: string, setId: string, done: boolean): void
  addSets(exerciseIds: string[], button: View | null): void
  removeSet(exerciseId: string, set: WorkoutExercise['sets'][number]): void
  addExercise(exerciseId: string, name: string, source: ExerciseSource): string
  removeExercise(exerciseId: string): void
  replaceExercise(exerciseId: string, replacementId: string, name: string, source: ExerciseSource): string
}

function PlusIcon({ color = colors.text }: { color?: string }) {
  return <Svg width={16} height={16} viewBox="0 0 24 24"><Path d="M12 5v14M5 12h14" fill="none" stroke={color} strokeWidth={2.4} strokeLinecap="round" /></Svg>
}

function SheetAddExercise({ session, onPress }: { session: ActiveWorkout; onPress: () => void }) {
  const full = session.exercises.length >= MAX_SESSION_EXERCISES
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: full }} disabled={full} onPress={onPress} style={({ pressed }) => [styles.sheetRow, full && styles.buttonDisabled, pressed && styles.headingPressed]}>
    <Text style={styles.sheetRowText}>Add exercise</Text><PlusIcon color={colors.muted} />
  </Pressable>
}

// A status that clears within the delay is never drawn, so a quick handover does not flash a loader or notice.
function Delayed({ ms, children }: { ms: number; children: React.ReactNode }) {
  const [due, setDue] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setDue(true), ms)
    return () => clearTimeout(timer)
  }, [ms])
  return due ? <FadeIn>{children}</FadeIn> : null
}

function FadeIn({ children }: { children: React.ReactNode }) {
  const [opacity] = useState(() => new Animated.Value(getReduceMotion() === true ? 1 : 0))
  useEffect(() => {
    const cached = getReduceMotion()
    if (cached === true) { opacity.setValue(1); return }
    const start = () => Animated.timing(opacity, { toValue: 1, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true }).start()
    if (cached === false) { start(); return }
    let active = true
    void readReduceMotion().then((reduced) => {
      if (!active) return
      if (reduced) opacity.setValue(1)
      else start()
    })
    return () => { active = false }
  }, [opacity])
  return <Animated.View style={{ opacity }}>{children}</Animated.View>
}

type HistoryRead = { state: ReadState<ExerciseHistory>; retry: () => void }

function MoreButton({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.exerciseRemove, pressed && styles.headingPressed]}>
    <Svg width={20} height={20} viewBox="0 0 24 24">{[5, 12, 19].map((cx) => <Circle key={cx} cx={cx} cy={12} r={1} fill="none" stroke={colors.muted} strokeWidth={2} />)}</Svg>
  </Pressable>
}

// The progression suggestion for the exercise on screen, with Apply; a pair shows it for its current member.
function ProgressionHint({ history, exercise, metadata, target, lowReadiness, units, editing }: {
  history: HistoryRead; exercise: WorkoutExercise; metadata: { category?: string; equipment?: string } | undefined; target: ProgressionInput['target'] | undefined; lowReadiness: boolean; units: Units; editing: EditingActions
}) {
  // The hint can change after the first set; closing one must not hide the next.
  const [closedHint, setClosedHint] = useState<string | null>(null)
  const progression = history.state.status === 'ready' && (!history.state.fromCache || history.state.data.sessions.length > 0) && target !== undefined ? buildProgression({
    exercise, sessions: history.state.data.sessions, target, equipment: metadata?.equipment, category: metadata?.category, units, lowReadiness, now: Date.now(),
  }) : null
  const hint = sessionHint(progression, exercise.sets, units, metadata?.equipment)
  const suggestion = hint && hint.label !== closedHint ? hint : null
  return <>
      {suggestion && <View style={styles.hint}>
        <Text style={styles.hintText}>{progression?.trial?.maxWeight === null && suggestion.weight !== undefined && metadata?.equipment !== 'dumbbell'
          ? <>Try <Text style={styles.hintApplyText}>{kgToDisplayWeight(suggestion.weight, units)} {units}</Text> for {progression.ceiling} reps</>
          : suggestion.label}</Text>
        {(suggestion.weight !== undefined || suggestion.reps !== undefined) && <Pressable accessibilityRole="button" hitSlop={{ top: 4, bottom: 4 }}
          onPress={() => { editing.applyOverload(exercise.clientId, { weight: suggestion.weight, reps: suggestion.reps }); setClosedHint(suggestion.label) }}
          style={({ pressed }) => [styles.hintApply, pressed && styles.headingPressed]}><Text style={styles.hintApplyText}>Apply</Text></Pressable>}
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss suggestion" onPress={() => setClosedHint(suggestion.label)}
          style={({ pressed }) => [styles.hintClose, pressed && styles.headingPressed]}><Icon name="close" size={16} /></Pressable>
      </View>}
  </>
}

function HistoryStatus({ reads, retry }: { reads: ReadState<ExerciseHistory>[]; retry: () => void }) {
  const action = historyAction(reads)
  if (!action) return null
  return <Pressable accessibilityRole="button" onPress={retry} style={styles.lookupAction}>
    <Text style={styles.lookupText}>{action === 'retry' ? 'History unavailable · Retry' : 'History saved on this device · Refresh'}</Text>
  </Pressable>
}

function ExerciseLedger({ history, exercise, units, target, unlogged, planPending, panelSet, onSelectSet, drawnSetId, editing, rowRef, onRowLayout }: {
  history: HistoryRead; exercise: WorkoutExercise; target?: TemplateExercise; unlogged: boolean; planPending: boolean; units: Units; panelSet: number; onSelectSet: (setId: string) => void; drawnSetId: string | null; editing: EditingActions
  rowRef: React.RefObject<View | null>; onRowLayout: () => void
}) {
  const reference = historyReference(history.state, target, units, { unlogged, planPending })
  const addButton = useRef<View>(null)
  return <Moving grows style={styles.exerciseCard}>
    <View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.setGrid, styles.setHeaderGrid]}>
        <Text style={[styles.setHeaderCell, styles.setToggleColumn, styles.setHeaderCentered]}>Set</Text>
        <Text style={[styles.setHeaderCell, styles.setValue]}>{reference.label}</Text>
        <Text style={[styles.setHeaderCell, styles.setValue]}>Today · {units}</Text>
        <View style={styles.setTrailingColumn} />
      </View>
      <SetRows rowRef={rowRef}>{exercise.sets.map((set, index) => {
        const previousText = reference.value(index)
        const current = index === panelSet
        const today = setPairLabel(set, units)
        return <Moving row key={set.clientId} style={styles.setGrid}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${set.done ? 'Unmark' : 'Mark'} set ${index + 1} for ${exercise.name}`}
            onPress={() => editing.setDone(exercise.clientId, set.clientId, !set.done)} style={[styles.setToggleColumn, styles.setTouchTarget]}>
            {set.done && !current ? <SetTick draw={drawnSetId === set.clientId} />
              : <Text style={[styles.setToggle, current && styles.setToggleCurrent]}>{index + 1}</Text>}
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={`Edit set ${index + 1}: ${`${reference.label} ${previousText}`.trim()}, today ${setPairSpokenLabel(set, units)}`} accessibilityState={{ selected: current }}
            onPress={() => onSelectSet(set.clientId)} style={styles.setValues}>
            <Text numberOfLines={1} style={[styles.setCellMuted, styles.setValue]}>{previousText}</Text>
            <Text numberOfLines={1} style={[styles.setToday, styles.setValue, set.done && styles.setTodayDone, current && styles.setTodayCurrent]}>{today}</Text>
          </Pressable>
          {current ? <RemoveSetButton label={`Remove set ${index + 1}`} onRemove={() => editing.removeSet(exercise.clientId, set)} />
            : <View style={styles.setTrailingColumn} />}
          {current && <View ref={rowRef} collapsable={false} onLayout={onRowLayout} style={styles.rowMarker} />}
        </Moving>
      })}</SetRows>
      <Moving><HistoryStatus reads={[history.state]} retry={history.retry} />
      <Pressable ref={addButton} accessibilityRole="button" accessibilityLabel={`Add set to ${exercise.name}`} onPress={() => editing.addSets([exercise.clientId], addButton.current)}
        style={({ pressed }) => [styles.addSetButton, pressed && styles.setStepperPressed]}><View style={styles.addSetContent}>
          <Svg width={15} height={15} viewBox="0 0 24 24"><Path d="M12 5v14M5 12h14" fill="none" stroke={colors.muted} strokeWidth={2.4} strokeLinecap="round" /></Svg>
          <Text style={styles.addSetText}>Add set</Text>
        </View></Pressable></Moving>
    </View>
  </Moving>
}

function RemoveSetButton({ label, onRemove }: { label: string; onRemove: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onRemove} style={[styles.setTrailingColumn, styles.setTouchTarget]}>
    <Svg width={15} height={15} viewBox="0 0 24 24" style={{ alignSelf: 'center' }}><Path d="m18 6-12 12M6 6l12 12" fill="none" stroke={colors.mutedSoft} strokeWidth={2} strokeLinecap="round" /></Svg>
  </Pressable>
}

const exerciseIdentity = (exercise: WorkoutExercise, index: number) => exercise.clientId ?? `${exercise.exerciseSource}:${exercise.exerciseId}:${index}`

// Another exercise of the list: its target before it starts, its progress after.
function CollapsedExercise({ exercise, units, onPress }: { exercise: WorkoutExercise; units: Units; onPress: () => void }) {
  const done = exercise.sets.filter((set) => set.done).length
  const finished = done > 0 && done === exercise.sets.length
  const progress = done ? `${done} of ${exercise.sets.length} ${pluralize(exercise.sets.length, 'set', 'sets')}` : exerciseTargetLabel(exercise.sets, units)
  return <Pressable accessibilityRole="button" accessibilityLabel={`${exercise.name}, ${progress}. Open`} onPress={onPress}
    style={({ pressed }) => [styles.listRow, pressed && styles.headingPressed]}>
    {finished && <Icon name="check" size={15} color={colors.muted} />}
    <Text numberOfLines={1} style={[styles.listName, finished && styles.listNameDone]}>{exercise.name}</Text>
    <Text style={styles.listMeta}>{progress}</Text>
    <Icon name="chevron-right" size={16} />
  </Pressable>
}

const MEMBER_LETTERS = 'ABCDEF'
// A pair or circuit as one block: its members once, then every set in the order it is done, round by round.
function GroupBlock({ uid, session, indices, currentIndex, panelSet, units, editing, drawnSetId, onSelect, onRemove, sessionKey, targets, planPending, onCurrentRow, rowRef }: {
  uid: string; session: ActiveWorkout; indices: number[]; currentIndex: number; panelSet: number; units: Units; editing: EditingActions; drawnSetId: string | null
  onSelect: (exerciseId: string, setId: string) => void; onRemove: (exercise: WorkoutExercise) => void; sessionKey: string
  targets: (TemplateExercise | undefined)[]; planPending: boolean; onCurrentRow: (event: LayoutChangeEvent) => void; rowRef: React.RefObject<View | null>
}) {
  const members = indices.map((index) => session.exercises[index]!)
  const memberKey = members.map((member) => `${member.exerciseSource}:${member.exerciseId}`).join('|')
  const loadHistory = useCallback(() => {
    return groupHistory(members.map(member => readExerciseHistory(uid, member.exerciseId, member.exerciseSource)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, memberKey])
  const { state, retry } = useSessionRead(JSON.stringify(['group-history', uid, sessionKey, indices, memberKey]), loadHistory, true, { keepWhileRefreshing: true })
  const histories = state.status === 'ready' ? state.data : indices.map(() => state)
  const rows = roundRows(session.exercises, indices)
  const roles = sessionRoles(session.exercises)
  const rest = groupRestSec(indices.map((index) => roles[index] ?? 'compound'), session.compression?.shortRest === true, false)
  const letter = (index: number) => MEMBER_LETTERS[indices.indexOf(index)] ?? '?'
  const { references, column } = groupReference(indices.map((member, i) => historyReference(histories[i]!, targets[member], units,
    { unlogged: unloggedAtStart(uid, session.sessionId, members[i]!), planPending })))
  const addButton = useRef<View>(null)
  return <View accessibilityLabel={members.length === 2 ? 'Superset' : 'Circuit'} style={styles.group}>
    {members.map((member, position) => indices[position] !== currentIndex && <View key={member.clientId} style={styles.groupMember}>
      <Text style={styles.groupLetter}>{MEMBER_LETTERS[position]}</Text>
      <View style={styles.flex}>
        <Text numberOfLines={1} style={styles.groupMemberName}>{member.name}</Text>
      </View>
      <MoreButton label={`More for ${member.name}`} onPress={() => onRemove(member)} />
    </View>)}
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.setGrid, styles.setHeaderGrid]}>
      <Text style={[styles.setHeaderCell, styles.setToggleColumn, styles.setHeaderCentered]}>Set</Text>
      <Text style={[styles.setHeaderCell, styles.setValue]}>{column}</Text>
      <Text style={[styles.setHeaderCell, styles.setValue]}>Today · {units}</Text>
      <View style={styles.setTrailingColumn} />
    </View>
    <SetRows rowRef={rowRef} style={styles.groupRows}>{rows.map(({ round, member, setIndex }, position) => {
      const exercise = session.exercises[member]!
      const set = exercise.sets[setIndex]!
      const current = member === currentIndex && setIndex === panelSet
      const reference = references[indices.indexOf(member)]!
      const previous = reference.value(setIndex)
      const label = `${round + 1}${letter(member)}`
      const roundEnd = rows[position + 1]?.round !== round && position < rows.length - 1
      return <Moving row key={set.clientId}>
        <View style={styles.setGrid}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${set.done ? 'Unmark' : 'Mark'} set ${label} for ${exercise.name}`}
            onPress={() => editing.setDone(exercise.clientId, set.clientId, !set.done)} style={[styles.setToggleColumn, styles.setTouchTarget]}>
            {set.done && !current ? <View style={styles.pairDone}><Text style={styles.pairDoneLabel}>{label}</Text><SetTick draw={drawnSetId === set.clientId} /></View> : <Text style={[styles.setToggle, current && styles.setToggleCurrent]}>{label}</Text>}
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: current }} accessibilityLabel={`${label}, ${exercise.name}: ${`${reference.label} ${previous}`.trim()}, today ${setPairSpokenLabel(set, units)}${set.done ? ', logged' : ''}`}
            onPress={() => onSelect(exercise.clientId, set.clientId)} style={styles.setValues}>
            <Text numberOfLines={1} style={[styles.setCellMuted, styles.setValue]}>{previous}</Text>
            <Text numberOfLines={1} style={[styles.setToday, styles.setValue, set.done && styles.setTodayDone, current && styles.setTodayCurrent]}>{setPairLabel(set, units)}</Text>
          </Pressable>
          {current ? <RemoveSetButton label={`Remove set ${label} for ${exercise.name}`} onRemove={() => editing.removeSet(exercise.clientId, set)} />
            : <View style={styles.setTrailingColumn} />}
          {/* Mounts again whenever another row becomes current, so the list can bring it into view. */}
          {current && <View key={set.clientId} ref={rowRef} collapsable={false} onLayout={onCurrentRow} style={styles.rowMarker} />}
        </View>
        {roundEnd && rest > 0 && <View style={styles.roundRest}><Text style={styles.roundRestText}>rest {Math.floor(rest / 60)}:{String(rest % 60).padStart(2, '0')}</Text><View style={styles.roundRestRule} /></View>}
      </Moving>
    })}</SetRows>
    <Moving style={styles.groupRows}><HistoryStatus reads={histories} retry={retry} />
    <Pressable ref={addButton} accessibilityRole="button" onPress={() => editing.addSets(members.map((member) => member.clientId), addButton.current)}
      style={({ pressed }) => [styles.addSetButton, pressed && styles.setStepperPressed]}><View style={styles.addSetContent}>
        <Svg width={15} height={15} viewBox="0 0 24 24"><Path d="M12 5v14M5 12h14" fill="none" stroke={colors.muted} strokeWidth={2.4} strokeLinecap="round" /></Svg>
        <Text style={styles.addSetText}>Add round</Text>
      </View></Pressable></Moving>
  </View>
}

function currentExerciseIndex(session: ActiveWorkout, manual: string | null) {
  const picked = session.exercises.findIndex((exercise, index) => exerciseIdentity(exercise, index) === manual)
  return picked >= 0 ? picked : focusExerciseIndex(session.exercises)
}

// The plan's day as written, whatever Shorten did to the session, with the weights Train starts from.
function PlanDay({ uid, exercises, units }: { uid: string; exercises: TemplateExercise[]; units: Units }) {
  const load = useCallback(async () => ({
    data: new Map(await Promise.all(exercises.map(async ({ exerciseId, exerciseSource }) => (
      [`${exerciseSource}:${exerciseId}`, await readTemplateBestSet(uid, exerciseId, exerciseSource).catch(() => null)] as const
    )))),
    fromCache: false,
  }), [uid, exercises])
  const best = useSessionRead(JSON.stringify(['plan-best', uid, exercises.map(({ exerciseId, exerciseSource }) => `${exerciseSource}:${exerciseId}`)]), load)
  const weightOf = (exercise: TemplateExercise) => best.state.status === 'ready'
    ? templateStartWeight(exercise, best.state.data.get(`${exercise.exerciseSource}:${exercise.exerciseId}`))
    : 0
  return <TodayList exercises={exercises} today={null} weightOf={weightOf} units={units} />
}

const panelBottom = 14

function WorkoutLedger({ uid, session, units, sessionKey, history, editing, currentIndex, panelSet, onGoTo, onSelectSet, onSelectMemberSet, onCurrentLayout, bodyHeight, blockRef, rowRef, onRemoveExercise, picking, onPicking, replacing, onReplaced, drawnSetId, targets, planPending, motion }: {
  uid: string; session: ActiveWorkout; units: Units; sessionKey: string; history: HistoryRead; editing: EditingActions; currentIndex: number; panelSet: number
  onGoTo: (id: string) => void; onSelectSet: (setId: string) => void; onSelectMemberSet: (exerciseId: string, setId: string) => void; onCurrentLayout: () => void
  bodyHeight: number; blockRef: React.Ref<View>; rowRef: React.RefObject<View | null>; motion: SetMotion
  onRemoveExercise: (exercise: WorkoutExercise) => void; picking: boolean; onPicking: (picking: boolean) => void; drawnSetId: string | null
  replacing: WorkoutExercise | null; onReplaced: (exerciseId: string, replacementId: string) => void
  targets: (TemplateExercise | undefined)[]; planPending: boolean
}) {
  // Android clamps the offset before onLayout, including each frame of keyboard dismissal.
  const shortestPanel = styles.panel.paddingTop + styles.panelStatus.minHeight + styles.panelAction.minHeight
    + useSafeAreaInsets().bottom + panelBottom
  const loadMetadata = useCallback(() => readExerciseMetadata(uid), [uid])
  const hasCustom = session.exercises.some((exercise) => exercise.exerciseSource === 'user')
  const catalog = useSessionRead(JSON.stringify([uid, sessionKey]), loadMetadata, hasCustom || picking || replacing !== null)
  const openPicker = () => { catalog.retry(); onPicking(true) }
  const loadRecent = useCallback(() => readRecentWorkouts(uid, 10), [uid])
  const recent = useSessionRead(`recent-exercises:${uid}`, loadRecent, session.exercises.length === 0 || picking)
  const quickPicks = recent.state.status === 'ready' ? recentExercisePicks(recent.state.data) : []
  const addAndPrefill = (id: string, name: string, source: ExerciseSource) => {
    const added = editing.addExercise(id, name, source)
    if (!added) return
    onGoTo(added)
    void readExerciseHistory(uid, id, source).then(({ data }) => {
      const best = bestSet(data.sets, id, source)
      if (best && best.weight > 0) editing.prefillSets(added, best.weight, best.reps)
    }).catch(() => undefined)
  }
  const replaceAndPrefill = (old: WorkoutExercise, id: string, name: string, source: ExerciseSource) => {
    const replaced = editing.replaceExercise(old.clientId, id, name, source)
    if (!replaced) return
    onReplaced(old.clientId, replaced)
    void readExerciseHistory(uid, id, source).then(({ data }) => {
      const best = bestSet(data.sets, id, source)
      if (best && best.weight > 0) editing.prefillWeights(replaced, best.weight)
    }).catch(() => undefined)
  }
  const picker = picking && <ExercisePicker userExercises={catalog.state} recent={quickPicks} onRetryUserExercises={catalog.retry} onClose={() => onPicking(false)} createFor={uid}
    onSelect={(id, name, source) => {
      onPicking(false)
      addAndPrefill(id, name, source)
    }} />
  const replacingCategory = replacing && (replacing.exerciseSource === 'global' ? exerciseCatalog.find(({ id }) => id === replacing.exerciseId)
    : catalog.state.status === 'ready' ? catalog.state.data.find(({ id }) => id === replacing.exerciseId) : undefined)?.category
  const replacePicker = replacing && <ExercisePicker key={replacing.clientId} title={`Replace ${replacing.name}`} initialCategory={replacingCategory ?? undefined}
    userExercises={catalog.state} onRetryUserExercises={catalog.retry} onClose={() => onPicking(false)} createFor={uid}
    onSelect={(id, name, source) => {
      onPicking(false)
      replaceAndPrefill(replacing, id, name, source)
    }} />
  if (session.exercises.length === 0) return <View style={styles.exerciseStack}>
    <View accessibilityLabel="No exercises yet" style={styles.emptyWorkout}>
      <Pressable accessibilityRole="button" accessibilityLabel="Add exercise" onPress={openPicker}
        style={({ pressed }) => [styles.primaryAction, styles.buttonPrimary, styles.emptyWorkoutAction, pressed && styles.buttonPressed]}>
        <PlusIcon color={colors.onPrimary} /><Text style={styles.primaryActionText}>Add exercise</Text>
      </Pressable>
    </View>
    {quickPicks.length > 0 && <View style={styles.quickStart}>
      <Text accessibilityRole="header" style={styles.quickStartTitle}>Recently used</Text>
      <View style={styles.quickPickList}>
        {quickPicks.map(({ id, name, source }) => {
          const category = exerciseCatalog.find((exercise) => exercise.id === id)?.category
          return <Pressable key={`${source}:${id}`} accessibilityRole="button" onPress={() => addAndPrefill(id, name, source)}
            style={({ pressed }) => [styles.quickPick, pressed && styles.setStepperPressed]}>
            <View style={styles.quickPickCopy}>
              <Text numberOfLines={1} style={styles.quickPickName}>{name}</Text>
              {category && <Text style={styles.quickPickMeta}>{EXERCISE_CATEGORY_LABELS[category] ?? category}</Text>}
            </View>
            <Text style={styles.quickPickAction}>Add</Text>
          </Pressable>
        })}
      </View>
    </View>}
    {picker}
    {replacePicker}
  </View>
  const blocks = sessionBlocks(session.exercises)
  const open = blocks.findIndex(block => block.kind === 'group' ? block.indices.includes(currentIndex) : block.index === currentIndex)
  const rows = blocks.map((block) => {
    if (block.kind === 'group' && !block.indices.includes(currentIndex)) {
      const members = block.indices.map((index) => session.exercises[index]!)
      const rounds = Math.max(...members.map((member) => member.sets.length))
      const doneRounds = Math.min(...members.map((member) => member.sets.filter((set) => set.done).length))
      // The first open set in the order the round runs: 1B before 2A.
      const next = roundRows(session.exercises, block.indices).find(({ member, setIndex }) => !session.exercises[member]!.sets[setIndex]!.done)?.member ?? block.indices[0]!
      const kind = members.length === 2 ? 'Superset' : 'Circuit'
      return <Pressable key={block.group} accessibilityRole="button" accessibilityLabel={`${kind}: ${members.map((member) => member.name).join(' and ')}. Open`} onPress={() => onGoTo(exerciseIdentity(session.exercises[next]!, next))}
        style={({ pressed }) => [styles.listRow, pressed && styles.headingPressed]}>
        <Text numberOfLines={1} style={styles.listName}><Text style={styles.listMeta}>{kind} · </Text>{members.map((member) => member.name).join(' + ')}</Text>
        <Text style={styles.listMeta}>{doneRounds ? `${doneRounds} of ${rounds}` : rounds} {pluralize(rounds, 'round', 'rounds')}</Text>
        <Icon name="chevron-down" size={16} />
      </Pressable>
    }
    if (block.kind === 'group') return <LayoutAnimationConfig key={block.group} skipEntering skipExiting><View ref={blockRef} collapsable={false} onLayout={onCurrentLayout}>
      <GroupBlock uid={uid} session={session} indices={block.indices} currentIndex={currentIndex} panelSet={panelSet} units={units} editing={editing}
        drawnSetId={drawnSetId} onSelect={onSelectMemberSet} onRemove={onRemoveExercise} sessionKey={sessionKey} onCurrentRow={onCurrentLayout} rowRef={rowRef}
        targets={targets} planPending={planPending} /></View></LayoutAnimationConfig>
    const exercise = session.exercises[block.index]!
    const id = exerciseIdentity(exercise, block.index)
    return block.index === currentIndex
      ? <LayoutAnimationConfig key={id} skipEntering skipExiting><View ref={blockRef} collapsable={false} onLayout={onCurrentLayout}><ExerciseLedger history={history} exercise={exercise} units={units} panelSet={panelSet} onSelectSet={onSelectSet}
        target={targets[block.index]} unlogged={unloggedAtStart(uid, session.sessionId, exercise)} planPending={planPending}
        editing={editing} drawnSetId={drawnSetId} rowRef={rowRef} onRowLayout={onCurrentLayout} /></View></LayoutAnimationConfig>
      : <CollapsedExercise key={id} exercise={exercise} units={units} onPress={() => onGoTo(id)} />
  })
  const openBlock = blocks[open]
  return <SetMotionContext value={motion}><View style={styles.exerciseStack} onLayout={onCurrentLayout}>
    {hasCustom && catalog.state.status === 'error' && <Pressable onPress={catalog.retry} accessibilityRole="button" style={styles.lookupAction}><Text style={styles.lookupText}>Exercise details unavailable · Retry</Text></Pressable>}
    {rows.slice(0, open)}
    <View style={{ minHeight: Math.max(0, bodyHeight - shortestPanel), paddingBottom: 16 }}>
      {rows[open]}
      {/* A new view for each open exercise: this moves for its sets, not when another one opens. */}
      <Moving key={openBlock?.kind === 'group' ? openBlock.group : currentIndex}>
        {rows.slice(open + 1)}
        <Pressable accessibilityRole="button" accessibilityLabel="Add exercise" onPress={openPicker} style={({ pressed }) => [styles.listAdd, pressed && styles.headingPressed]}>
          <Text style={styles.listName}>Add exercise</Text><Icon name="chevron-right" />
        </Pressable>
      </Moving>
    </View>
    {picker}
    {replacePicker}
  </View></SetMotionContext>
}

// In memory for this process; a fresh process takes the rest back from the latest logged set, without +30 s or Skip.
let restChecked: RestCheck | null = null
// When the last rest was started or skipped: adding a set brings back only the rest of a set logged after that.
let restHandled: RestCheck | null = null

function RestBar({ rest, label, onSkip }: { rest: Rest; label: string; onSkip: () => void }) {
  const now = useRestClock(rest)
  const { finished, text } = restClock(rest, now)
  const skip = useRef(onSkip)
  skip.current = onSkip
  useEffect(() => {
    if (!finished) return
    if (restJustEnded(rest, Date.now())) Vibration.vibrate([0, 120, 60, 120])
    const timeout = setTimeout(() => skip.current(), 3500)
    return () => clearTimeout(timeout)
  }, [finished, rest])
  return <Reanimated.View entering={getReduceMotion() === false ? statusIn : undefined} accessibilityRole="timer" accessibilityLiveRegion={finished ? 'polite' : 'none'} style={styles.panelStatus}>
    <View style={styles.restTrack}>{!finished && <RestFill startedAt={rest.startedAt} totalSec={rest.totalSec} style={styles.restFill} />}</View>
    {finished ? <Text style={styles.panelStatusText}>Ready — time for the next set</Text> : <>
      <Text style={styles.restLabel}>{label}</Text>
      <Text style={styles.restValue}>{text}</Text>
    </>}
    {!finished && <Pressable accessibilityRole="button" accessibilityLabel="Add 30 seconds" onPress={() => extendRest(30)} style={[styles.restAction, styles.restAddTime]}><Text numberOfLines={1} style={styles.restActionText}>+30 s</Text></Pressable>}
    <View style={styles.flex} />
    <Pressable accessibilityRole="button" accessibilityLabel="Skip rest" onPress={onSkip} style={styles.restAction}><Text numberOfLines={1} style={styles.restActionText}>Skip</Text></Pressable>
  </Reanimated.View>
}

function SetStepper({ label, step, onStep }: { label: string; step: number; onStep: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={`Adjust ${label} by ${step > 0 ? '+' : ''}${step}`} onPress={onStep}
    style={({ pressed }) => [styles.panelStep, pressed && styles.setStepperPressed]}><Text style={styles.panelStepText}>{step > 0 ? '+' : '−'}</Text></Pressable>
}

function SetPanel({ exercise, setIndex, letter, backTo, rowHidden, units, rejectedEdits, editing, rest, hint, inset, weightRef, nextName, finishing, onLog, onClearSelection, onNext, onFinish }: {
  exercise: WorkoutExercise; setIndex: number; letter: string | null; backTo: string | null; rowHidden: boolean; units: Units; rejectedEdits?: readonly EditTarget[]; editing: EditingActions; rest: React.ReactNode; hint: React.ReactNode; inset: number; weightRef: React.Ref<TextInput>
  nextName: string | null; finishing: boolean; onLog: () => void; onClearSelection: () => void; onNext: () => void; onFinish: () => void
}) {
  const set = setIndex >= 0 ? exercise.sets[setIndex] : undefined
  const rejectedInput = (field: 'weight' | 'reps') => rejectedEdits?.find(([action, ex, id]) => action === field && ex === exercise.clientId && id === set?.clientId) ?? null
  const number = setIndex + 1
  const steppedWeight = useRef(0)
  const steppedReps = useRef(0)
  const adjust = (field: 'weight' | 'reps', delta: number) => {
    if (!set) return
    const stepped = field === 'weight' ? steppedWeight : steppedReps
    stepped.current = Math.sign(delta)
    editing.adjustSet(exercise.clientId, set.clientId, field, delta)
  }
  const action = set?.done ? backTo ?? 'Done' : set ? 'Log set' : nextName ? `Go to ${nextName}` : finishing ? 'Finishing…' : 'Finish workout'
  const line = setPanelLine(set, setIndex, exercise.name, rowHidden ? letter : null, rowHidden, nextName !== null)
  return <KeyboardLift accessibilityLabel="Current set" rest={inset + panelBottom} gap={8} style={styles.panel}>
    {rest ?? (line && <View style={styles.panelStatus}><Text numberOfLines={1} style={styles.panelStatusText}>{line}</Text></View>)}
    {hint}
    {set && <View style={styles.panelNums}>
      <View style={styles.panelNum}>
        <SetStepper label="weight" step={-weightStep(units)} onStep={() => adjust('weight', displayWeightDeltaToKg(-weightStep(units), units))} />
        <View style={styles.panelValue}><SetValueInput key={`${set.clientId}:weight`} rejectedEdit={rejectedInput('weight')} stepped={steppedWeight} value={set.weight} units={units} field="weight" inputRef={weightRef}
          label={`Weight, ${exercise.name}, set ${number}, ${units}`} unit={units} onChange={(value) => editing.updateSet(exercise.clientId, set.clientId, 'weight', value)} /></View>
        <SetStepper label="weight" step={weightStep(units)} onStep={() => adjust('weight', displayWeightDeltaToKg(weightStep(units), units))} />
      </View>
      <View style={styles.panelNum}>
        <SetStepper label="reps" step={-1} onStep={() => adjust('reps', -1)} />
        <View style={styles.panelValue}><SetValueInput key={`${set.clientId}:reps`} rejectedEdit={rejectedInput('reps')} stepped={steppedReps} value={set.reps} units={units} field="reps"
          label={`Reps, ${exercise.name}, set ${number}`} unit="reps" onChange={(value) => editing.updateSet(exercise.clientId, set.clientId, 'reps', value)} /></View>
        <SetStepper label="reps" step={1} onStep={() => adjust('reps', 1)} />
      </View>
    </View>}
    <Pressable accessibilityRole="button" accessibilityLabel={set && !set.done ? `Log set ${number} for ${exercise.name}` : action} disabled={!set && !nextName && finishing}
      onPress={set?.done ? onClearSelection : set ? onLog : nextName ? onNext : onFinish} style={({ pressed }) => [styles.panelAction, (set?.done || !!rest) && styles.panelActionQuiet, !set && !nextName && finishing && styles.buttonDisabled, pressed && styles.buttonPressed]}>
      <Text style={[styles.panelActionText, (set?.done || !!rest) && styles.panelActionQuietText]}>{action}</Text>
    </Pressable>
  </KeyboardLift>
}

// Copy mirrors the web closure alerts in WorkoutPage.
type ClosureNoticeStatus = Exclude<ClosureState['status'], 'loading' | 'ready' | 'submitting'>

const CLOSURE_COPY: Record<ClosureNoticeStatus, { title: string; copy: string; action: string }> = {
  read_failed: { title: 'Could not check the saved workout request.', copy: 'Editing and closing stay locked until its local recovery record can be read.', action: 'Try again' },
  corrupt: { title: 'The saved workout request is damaged.', copy: 'Its files were preserved. Editing and closing stay locked until recovery succeeds.', action: 'Try again' },
  intent_storage_failed: { title: 'Could not save the close request on this device.', copy: 'The server was not contacted. Retry the local save, or return to editing.', action: 'Retry local save' },
  retry_storage_failed: { title: 'Could not safely save the retry.', copy: 'The earlier request may already have reached the server. Editing remains locked while its last saved copy is preserved.', action: 'Retry recovery' },
  resolution_storage_failed: { title: 'The server answered, but local recovery could not be cleared.', copy: 'Your workout stays locked until this device saves the resolved state.', action: 'Retry local recovery' },
  closure_unconfirmed: { title: 'Could not confirm session closure.', copy: 'Your workout data is preserved. Editing is locked until the server confirms the outcome.', action: 'Try again' },
  closure_rejected: { title: 'The server did not accept this workout.', copy: 'Some set data is invalid: reps must be whole numbers from 1 to 1000 and weight between 0 and 2000 kg. Correct it and try again.', action: 'Return to editing' },
  closure_failed: { title: 'This session cannot be closed.', copy: 'The server refused this request. Try again, or reopen the app to see the latest state.', action: 'Try again' },
  auth_required: { title: 'Your sign-in session needs refreshing.', copy: 'Your workout data is preserved. Sign in again, then retry closing the session.', action: 'Sign in again' },
  session_mismatch: { title: 'This session is no longer active on the server.', copy: 'Could not automatically sync the session opened on another device.', action: 'Try again' },
  closure_conflict: { title: 'The server rejected closing this session.', copy: 'This session was already closed with a different outcome, and automatic reconciliation failed.', action: 'Try again' },
  active_session_changed: { title: 'The session changed on another device.', copy: 'Review the current workout before trying again.', action: 'Load current session' },
}

function ClosureNotice({ closure, savingInButton, onRetry, onDismiss, onSignIn }: { closure: ClosureState; savingInButton: boolean; onRetry: () => void; onDismiss: () => void; onSignIn: () => void }) {
  if (closure.status === 'ready') return null
  if (closure.status === 'loading') return <View accessibilityLiveRegion="polite" style={styles.closureNotice}>
    <ActivityIndicator color={colors.accent} />
    <Text style={styles.syncTitle}>Checking saved workout requests…</Text>
    <Text style={styles.syncCopy}>Editing and closing stay locked until recovery is checked.</Text>
  </View>
  // With the session on screen saving shows in the Finish button, so the session does not move down under the finger.
  if (closure.status === 'submitting') return savingInButton ? null : <View accessibilityLiveRegion="polite" style={styles.closureNotice}>
    <ActivityIndicator color={colors.accent} />
    <Text style={styles.syncTitle}>{closure.intent.action === 'finish' ? 'Saving workout…' : 'Discarding workout…'}</Text>
  </View>
  const { title, copy, action } = CLOSURE_COPY[closure.status]
  const canDismiss = closure.status === 'active_session_changed' || closure.status === 'closure_conflict' || closure.status === 'session_mismatch' || closure.status === 'closure_rejected'
  const onPress = closure.status === 'auth_required' ? onSignIn : canDismiss ? onDismiss : onRetry
  return <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.closureNotice}>
    <Text style={styles.syncTitle}>{title}</Text>
    <Text style={styles.syncCopy}>{copy}</Text>
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.closureAction, styles.buttonPrimary, pressed && styles.buttonPressed]}>
      <Text style={styles.buttonText}>{action}</Text>
    </Pressable>
    {closure.status === 'intent_storage_failed' && <Pressable accessibilityRole="button" onPress={onDismiss} style={styles.closureAction}>
      <Text style={styles.syncActionText}>Return to editing</Text>
    </Pressable>}
  </View>
}

function heightOf(view: Pick<View, 'measure'>): number {
  let measured = 0
  view.measure((_x, _y, _w, height) => { measured = height })
  return measured
}

// Android runs scrollTo before it mounts the same commit, so it would stop at the old end of the list. Moving this first child
// makes the list scroll by the same distance after the new rows are laid out, in the same frame. It reaches the end of the
// content, so it stays the view Android anchors to however far up it has moved.
const scrollWithAnchor = { minIndexForVisible: 0 }
const ScrollAnchor = ({ top }: { top: number }) => <View pointerEvents="none" style={[styles.scrollAnchor, { top }]} />

function guardClosureInteraction<Args extends unknown[]>(canEdit: () => boolean, action: (...args: Args) => void): (...args: Args) => void
function guardClosureInteraction<Args extends unknown[], Result>(canEdit: () => boolean, action: (...args: Args) => Result, blockedResult: Result): (...args: Args) => Result
function guardClosureInteraction<Args extends unknown[], Result>(canEdit: () => boolean, action: (...args: Args) => Result, blockedResult?: Result) {
  return (...args: Args): Result | undefined => canEdit() ? action(...args) : blockedResult
}

function reportClosureRefusal(result: void | 'not_ready') {
  if (result === 'not_ready') showDialog('Close request not sent', 'The workout changed or is still syncing. Check your sets once you’re connected, then try again.')
}

function rejectedEditMessage(session: ActiveWorkout, targets: readonly EditTarget[]) {
  if (targets.length > 1) return 'Some changes were not saved. Enter them again.'
  const [action, exerciseId, setId] = targets[0]!
  const exercise = session.exercises.find(item => item.clientId === exerciseId)
  const index = exercise?.sets.findIndex(set => set.clientId === setId) ?? -1
  if (exercise && index >= 0) {
    const change = action === 'done' && !exercise.sets[index]!.done ? 'logged' : 'updated'
    return `Set ${index + 1} was not ${change}. Enter it again.`
  }
  return 'A change was not saved. Enter it again.'
}

const showRejection = (rejection: string) => showDialog('Device save failed', `${rejection} To continue without saving the change, dismiss the warning.`)

function SessionScreen({ user }: { user: AuthUser }) {
  const scroll = useRef<ScrollView>(null)
  const scrollY = useRef(0)
  const currentBlock = useRef<View>(null)
  const currentRow = useRef<View>(null)
  const content = useRef<View>(null!)
  const [bodyHeight, setBodyHeight] = useState(0)
  const viewportHeight = useRef(0)
  const keyboardHeight = useKeyboardState(keyboard => keyboard.isVisible ? keyboard.height : 0)
  const keyboardHeightRef = useRef(keyboardHeight)
  keyboardHeightRef.current = keyboardHeight
  const freeScrollBlock = useRef<View | null>(null)
  const scrolledAway = useRef<View | null>(null)
  const [hiddenRow, setHiddenRow] = useState<string | null>(null)
  const hiddenRowRef = useRef<string | null>(null)
  const revealFrame = useRef<number | null>(null)
  const adding = useRef<{ button: View; block: View | null } | null>(null)
  const [addDone, setAddDone] = useState<object | null>(null)
  const [pushed, setPushed] = useState(0)
  // Where Add set left the list; it stays there until the current set or the height of the list changes.
  const addHold = useRef<{ row: View; viewport: number } | null>(null)
  const openedKey = useRef<string | null>(null)
  const reduceMotion = useReduceMotion()
  const [still, setStill] = useState(false)
  // When the rows moved by an earlier change have arrived, and the same for the latest change.
  const slides = useRef({ block: '', earlier: 0, latest: 0 })
  const contentHeight = useRef(0)
  const isFocused = useIsFocused()
  const router = useRouter()
  const active = useActiveRuntime()
  const closureRuntime = useClosureRuntime()
  const {
    state, retry, retrySave, discardLocalChanges,
    updateSet, adjustSet, applyOverload, prefillSets, prefillWeights, logOpenSets, setDone, addSet, removeSet, addExercise, removeExercise, replaceExercise, setLabel, cutRest, refreshStart,
  } = active
  const rejectedEdits = state.status === 'ready' ? state.rejectedEdits : undefined
  const rejection = state.session && rejectedEdits && rejectedEditMessage(state.session, rejectedEdits)
  const syncProblem = state.status === 'ready' && (!!rejectedEdits || ['failed', 'storage-error', 'conflict'].includes(state.syncStatus))
  const { width, height, fontScale } = useWindowDimensions()
  const compact = height - keyboardHeight < 460
    || (keyboardHeight > 0 && state.status === 'ready' && (state.stale || syncProblem))
  const [sheet, setSheet] = useState<'options' | 'type' | 'plan' | null>(null)
  // The Shorten sheet belongs to one session; a session started in its place opens without it.
  const [cutFor, setCutFor] = useState<string | null>(null)
  const cutRequest = useCutRequest()
  // A request this screen could not honour does not open the sheet on a later visit.
  useFocusEffect(useCallback(() => () => {
    freeScrollBlock.current = null
    scrolledAway.current = null
    adding.current = null
    addHold.current = null
    requestCut(null)
  }, []))
  const [finishPrompt, setFinishPrompt] = useState<ActiveWorkout | null>(null)
  const [loggingAll, setLoggingAll] = useState<string | null>(null)
  const finishGate = useRef<() => boolean>(() => false)
  const [picker, setPicker] = useState<WorkoutPicker | null>(null)
  const [exerciseMenu, setExerciseMenu] = useState<string | null>(null)
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const [manualExercise, setManualExercise] = useState<{ sessionId: string; id: string } | null>(null)
  const rest = useRest()
  const [lastLogged, setLastLogged] = useState<{ exerciseId: string; setId: string; draw: boolean } | null>(null)
  const [selectedSet, setSelectedSet] = useState<{ exerciseId: string; setId: string } | null>(null)
  const weightInput = useRef<TextInput>(null)
  const [weightFocus, setWeightFocus] = useState(0)
  const changeRest = (next: Rest | null) => {
    if (next && next.startedAt !== getRest()?.startedAt) restHandled = { sessionId: next.sessionId, at: Date.now() }
    setRest(next)
  }
  const insets = useSafeAreaInsets()
  const { closure, completed, consumeDiscardNavigation, locked: closureLocked, handingOff, canEdit: canEditClosure, dismiss: dismissClosure } = closureRuntime
  const startClosure = (choice: ClosureChoice, expected: ActiveWorkout) => void closureRuntime.start(choice, expected).then(reportClosureRefusal)
  const retryClosure = () => void closureRuntime.retry().then(reportClosureRefusal)
  const [visit, setVisit] = useState<SessionVisit | null>(null)
  const { visit: currentVisit, loggingAllNow, picking, replacing, resume } = workoutVisit(visit, state, loggingAll, picker)
  const locked = closureLocked || loggingAllNow
  const sessionClosed = state.status === 'ready' && completed?.action === 'finish'
    && completed.workoutId === state.session.sessionId
  const launch = useOptionalLaunchRuntime()
  const replacementLocked = !!launch?.state.replacing
  const sessionLocked = locked || sessionClosed || replacementLocked
  const canEditCurrentSession = () => !sessionClosed && !replacementLocked && !loggingAllNow && canEditClosure()


  const doLogout = async () => {
    setLogoutError(null)
    try {
      await logout()
    } catch {
      setLogoutError('Could not sign out. Check your connection and try again.')
    }
  }

  const session = state.status === 'ready' ? state.session : null
  const userExercises = useUserExerciseMeta(user.uid, session)
  useLayoutEffect(() => {
    if (!session) return
    const next = reconcileRest(getRest(), restChecked, session, sessionRoles(session.exercises), session.compression?.shortRest === true, Date.now())
    restChecked = next.checked
    if (next.rest !== getRest()) changeRest(next.rest)
  }, [session])
  // Decided when the session or the screen comes into view, so a long workout is not interrupted mid-set.
  const sessionId = session?.sessionId
  const focusedVisit = isFocused ? currentVisit : null
  if (visit !== focusedVisit) setVisit(focusedVisit)
  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') setVisit(null) })
    return () => subscription.remove()
  }, []))
  const finishing = closure.status === 'submitting' && closure.intent.action === 'finish' && closure.intent.sessionId === sessionId
  const resumePrompt = resume && !sessionClosed && !finishing
  if (picker && (sessionClosed || (!picking && !replacing))) setPicker(null)
  if (resumePrompt) {
    if (sheet) setSheet(null)
    if (cutFor) setCutFor(null)
    if (exerciseMenu) setExerciseMenu(null)
  }
  if (finishPrompt && (resumePrompt || finishPrompt.sessionId !== sessionId)) setFinishPrompt(null)
  // App start (cold, or after Android Back destroyed the activity) opens a fresh `/`; web sends `/` to `/dashboard`.
  // Every later entry to `/` arrives with a session or an unfinished closure, so only this instance's first settled state decides.
  const [landing, setLanding] = useState(true)
  const destination = entryDestination(state.status, closure.status, !!completed)
  if (landing && destination === 'session') setLanding(false)
  const enteringTrain = landing && destination === 'train'
  useEffect(() => {
    if (completed?.action !== 'discard' || (state.status !== 'empty' && state.status !== 'ready')) return
    const action = consumeDiscardNavigation(sessionId ?? null, isFocused)
    if (action === 'restart') void launch?.start({ kind: 'empty' })
    if (action === 'train') router.replace('/dashboard')
  }, [state.status, sessionId, completed, consumeDiscardNavigation, isFocused, launch, router])
  // Only a server-confirmed absence with no closure result goes Home; a workout, a closure under recovery or a later visit stays here.
  useEffect(() => {
    if (enteringTrain && isFocused) router.replace('/dashboard')
  }, [enteringTrain, isFocused, router])
  // An error must reveal Retry without deciding the landing route.
  const settled = state.status !== 'loading' && state.status !== 'cache-miss' && closure.status !== 'loading'
  useEffect(() => { if (settled && !enteringTrain) revealApp() }, [settled, enteringTrain])
  const retrySync = state.status === 'ready' && (state.syncStatus === 'failed' || state.canRetryStorage)
    ? guardClosureInteraction(canEditCurrentSession, retrySave) : null
  // Closure is decided against the server's revision, so it waits for local edits to be acknowledged.
  const closable = (action: () => void) => () => {
    if (!isFocused || state.status !== 'ready' || sessionLocked) return
    if (!active.savedSession(state.session)) {
      if (rejection) return showRejection(rejection)
      if (retrySync) {
        const reason = state.canRetryStorage ? 'This device could not finish saving your workout.' : 'Your latest changes are not saved yet.'
        if (resumePrompt) return showDialog('Waiting for sync', reason, [{ text: 'Retry', onPress: retrySync }])
        return showDialog('Waiting for sync', `${reason} Tap Retry in the sync notice, then try again.`)
      }
      showDialog('Waiting for sync', state.stale ? 'Reconnect to confirm the workout is still active, then try again.'
        : state.syncStatus === 'conflict' ? 'This workout changed on another device. Resolve it in the sync notice first.'
          : 'Your latest changes are still syncing. Try again once they are saved.')
      return
    }
    action()
  }
  const closeQuestion = useRef<(() => void) | null>(null)
  const askWorkout = (...args: Parameters<typeof showDialog>) => { closeQuestion.current = showDialog(...args) }
  useLayoutEffect(() => () => {
    closeQuestion.current?.()
    closeQuestion.current = null
  }, [sessionId, isFocused, resumePrompt])
  // The exercise's ⋯ offers Replace while nothing is logged; removing always asks.
  const exerciseMore = (exercise: WorkoutExercise) => exercise.sets.some((set) => set.done) ? removePanelExercise(exercise) : setExerciseMenu(exercise.clientId)
  const removePanelExercise = (exercise: WorkoutExercise) => askWorkout(exercise.name, exerciseHasEnteredSets(exercise)
    ? 'Remove this exercise and its sets from the active session?' : 'Remove this exercise from the active session?', [
    { text: 'Keep', style: 'cancel' },
    { text: 'Remove exercise', style: 'destructive', onPress: () => panelEditing.removeExercise(exercise.clientId) },
  ])
  const discard = closable(() => askWorkout('Discard workout?', 'All data from this session will be lost.', [
    { text: 'Back', style: 'cancel' },
    { text: 'Discard workout', style: 'destructive', onPress: () => session && startClosure('discard', session) },
  ]))
  const discardOld = closable(() => { if (session) startClosure('discard-and-restart', session) })
  const discardEmpty = () => askWorkout('Finish without saving?', 'No sets are marked complete. The session will be discarded without saving a workout.', [
    { text: 'Back', style: 'cancel' },
    { text: 'Discard session', style: 'destructive', onPress: () => session && startClosure('discard', session) },
  ])
  const finish = closable(() => {
    if (!session) return
    const sets = session.exercises.flatMap((exercise) => exercise.sets)
    if (!sets.some((set) => set.done)) return loggableSetCount(session.exercises) > 0 ? setFinishPrompt(session) : discardEmpty()
    if (!session.sessionRevision) {
      showDialog('Waiting for sync', 'This workout has not been saved from this app yet. Change any set, then try again.')
      return
    }
    if (sets.every((set) => set.done)) return startClosure('finish', session)
    setFinishPrompt(session)
  })
  // The finish waits for the logged sets to reach the server and closes on their revision; a failed save leaves them logged.
  const logAllAndFinish = guardClosureInteraction(canEditCurrentSession, (expected: ActiveWorkout, confirmed = false) => {
    if (!active.savedSession(expected)) return reportClosureRefusal('not_ready')
    const unweighted = confirmed ? null : firstUnweightedOpenSet(expected.exercises, (exercise) => catalogueMeta(exercise.exerciseId, exercise.exerciseSource))
    if (unweighted) {
      const exercise = expected.exercises[unweighted.exerciseIndex]!
      const setId = exercise.sets[unweighted.setIndex]!.clientId
      // As for one set: Back and the backdrop run the cancel button, and onDismiss undoes it.
      askWorkout('No weight entered', 'Log this set without weight?', [
        { text: 'Enter weight', style: 'cancel', onPress: () => { selectMemberSet(exercise.clientId, setId); setWeightFocus(Date.now()) } },
        { text: 'Log without weight', onPress: () => latestLogAll.current(expected, true) },
      ], { onDismiss: () => { setManualExercise(manualExercise); setSelectedSet(selectedSet); setWeightFocus(0) } })
      return
    }
    setLoggingAll(expected.sessionId)
    void logOpenSets(expected).then((saved) => {
      setLoggingAll(null)
      if (!finishGate.current()) return
      if (saved?.sessionId === expected.sessionId) startClosure('finish', saved)
      else showDialog('Workout not finished', 'Check which sets were logged. Wait for sync, then try Finish again.')
    })
  })
  const latestLogAll = useRef(logAllAndFinish)
  latestLogAll.current = logAllAndFinish
  const finishSets = finishPrompt?.exercises.flatMap((exercise) => exercise.sets) ?? []
  const loggedSets = finishSets.filter((set) => set.done).length
  const finishCount = loggedSets || (finishPrompt ? loggableSetCount(finishPrompt.exercises) : 0)

  const confirmDiscardLocal = () => askWorkout(
    'Use latest workout?',
    'Your edits saved on this device will be discarded.',
    [
      { text: 'Keep local edits', style: 'cancel' },
      { text: 'Use latest', style: 'destructive', onPress: guardClosureInteraction(canEditCurrentSession, discardLocalChanges) },
    ],
  )

  const liveSession = state.status === 'ready' && !sessionClosed && !resumePrompt ? state.session : null
  useEffect(() => {
    finishGate.current = () => isFocused && !sessionClosed && !replacementLocked && !resumePrompt
    return () => { finishGate.current = () => false }
  })
  const menuExercise = liveSession?.exercises.find((exercise) => exercise.clientId === exerciseMenu) ?? null
  const manual = manualExercise?.sessionId === liveSession?.sessionId ? manualExercise?.id ?? null : null
  const panelIndex = liveSession ? currentExerciseIndex(liveSession, manual) : -1
  const panelExercise = panelIndex >= 0 ? liveSession?.exercises[panelIndex] : undefined
  const currentId = panelExercise ? exerciseIdentity(panelExercise, panelIndex) : null
  const goToExercise = (id: string) => {
    if (!liveSession) return
    setManualExercise({ sessionId: liveSession.sessionId, id })
    setSelectedSet(null)
    keepTick()
  }
  // A tick is drawn when its set is logged; coming back to that set and leaving it again shows it as it is.
  const keepTick = () => setLastLogged((logged) => logged && { ...logged, draw: false })
  const selectMemberSet = (exerciseId: string, setId: string) => {
    if (!liveSession) return
    keepTick()
    setManualExercise({ sessionId: liveSession.sessionId, id: exerciseId })
    setSelectedSet({ exerciseId, setId })
  }
  const sessionKey = state.status === 'ready' ? `${state.session.sessionId}:${state.stale}` : ''
  const templateId = state.status === 'ready' ? state.session.templateId : null
  const loadTemplates = useCallback(() => readTemplates(user.uid), [user.uid])
  const templates = useSessionRead(JSON.stringify(['templates', user.uid, sessionKey]), loadTemplates, Boolean(templateId), { keepWhileRefreshing: true })
  const savedPlan = templateId && templates.state.status === 'ready' ? templates.state.data.find(({ id }) => id === templateId) ?? null : null
  // The start has just confirmed its plan, so Plan and Target need not wait for the plans to be read again.
  const sessionPlan = state.status === 'ready' && templateId && templates.state.status !== 'ready' ? startPlan(user.uid, state.session.sessionId) : savedPlan
  const planDayAt = sessionPlan && state.status === 'ready' ? planDayIndex(sessionPlan, state.session.planDayId) : -1
  // Read here, not in the ledger, so Log set can compare with the last session.
  const sourceDay = sessionPlan?.days[planDayAt]?.exercises
  const targets = useMemo(() => liveSession && sourceDay?.length
    ? planPositions(sourceDay, liveSession.exercises).map(index => sourceDay[index]) : [], [liveSession, sourceDay])
  const readinessDay = todayKey()
  const loadReadiness = useCallback(() => readReadiness(user.uid, readinessDay), [user.uid, readinessDay])
  const readiness = useSessionRead(JSON.stringify(['readiness', user.uid, sessionKey, readinessDay]), loadReadiness, !!liveSession, { keepWhileRefreshing: true })
  const lowReadiness = readiness.state.status === 'ready' && readiness.state.data !== null && computeReadinessScore(readiness.state.data).tone === 'low'
  const metadata = panelExercise?.exerciseSource === 'global' ? exerciseCatalog.find(({ id }) => id === panelExercise.exerciseId)
    : userExercises?.get(`user:${panelExercise?.exerciseId}`)
  const target = !panelExercise || readiness.state.status === 'loading' || (templateId && templates.state.status === 'loading')
    ? undefined : planTarget(savedPlan, panelExercise.exerciseId, panelExercise.exerciseSource, liveSession?.planDayId)
  const historyId = panelExercise?.exerciseId ?? '', historySource = panelExercise?.exerciseSource ?? 'global'
  const loadHistory = useCallback(() => readExerciseHistory(user.uid, historyId, historySource), [user.uid, historyId, historySource])
  const history = useSessionRead(JSON.stringify([user.uid, sessionKey, historySource, historyId]), loadHistory, Boolean(historyId), { keepWhileRefreshing: true })
  const currentSetIndex = panelExercise ? panelSetIndex(panelExercise.sets, selectedSet?.exerciseId === currentId ? selectedSet?.setId ?? null : null) : -1
  const nextExerciseIndex = liveSession ? upNextQueue(liveSession.exercises, panelIndex)[0] ?? -1 : -1
  const panelGroup = liveSession && panelExercise && typeof panelExercise.group === 'string' ? sessionBlocks(liveSession.exercises).find((block) => block.kind === 'group' && block.indices.includes(panelIndex)) : undefined
  const panelLetter = panelGroup?.kind === 'group' ? MEMBER_LETTERS[panelGroup.indices.indexOf(panelIndex)] ?? '' : null
  const back = liveSession && panelExercise ? backTarget(liveSession.exercises, panelIndex) : null
  const panelPosition = panelGroup?.kind === 'group'
    ? `${panelGroup.indices.length === 2 ? 'Superset' : 'Circuit'} · Set ${currentSetIndex + 1}${panelLetter}`
    : `Set ${currentSetIndex + 1} of ${panelExercise?.sets.length}`
  const backTo = back && backLabel(back.setIndex, panelGroup?.kind === 'group' ? MEMBER_LETTERS[panelGroup.indices.indexOf(back.exerciseIndex)] ?? '' : null)
  const rowKey = panelExercise?.sets[currentSetIndex] ? `${panelExercise.clientId}:${panelExercise.sets[currentSetIndex]!.clientId}` : null
  const rowIds = liveSession && panelExercise ? (panelGroup?.kind === 'group' ? panelGroup.indices : [panelIndex]).flatMap((index) => liveSession.exercises[index]!.sets.map((set) => set.clientId)).join() : ''
  const rowsBlock = panelGroup?.kind === 'group' ? panelGroup.group : currentId ?? ''
  useLayoutEffect(() => {
    const { block, latest } = slides.current
    slides.current = block === rowsBlock ? { block, earlier: latest, latest: Date.now() + TODAY_MOTION.settle } : { block: rowsBlock, earlier: 0, latest: 0 }
  }, [rowsBlock, rowIds])
  // When the list itself moves with a new or removed set, the rows below stay under the finger and do not travel as well.
  // Rows already travelling go on: Reanimated leaves a view where its last animation ends if the next change comes without one.
  const holdRows = useCallback(() => { if (Date.now() > slides.current.earlier) setStill(true) }, [])
  // Moves the list in the frame that shows the commit in progress.
  const scrollWithLayout = useCallback((y: number) => {
    const distance = y - scrollY.current
    if (distance) holdRows()
    scrollY.current = y
    setPushed((current) => current + distance)
  }, [holdRows])
  // Android runs a scrollTo sent before that frame first and then adds the anchor's move to it, so a list already on its way gets none.
  const scrollTo = useCallback((y: number) => { if (y !== scrollY.current) scroll.current?.scrollTo({ y, animated: false }) }, [])
  const checkRow = useCallback((reveal: boolean, blockY?: number, move = scrollTo) => {
    const row = currentRow.current
    const block = currentBlock.current
    const inner = content.current
    const vh = viewportHeight.current
    if (!block || !inner || !vh) return
    if (!row) {
      if (blockY !== undefined) move(blockY)
      return
    }
    const hold = addHold.current
    const held = hold?.row === row && Math.abs(hold.viewport - vh) < 1
    if (reveal && !held) addHold.current = null
    row.measureLayout(inner, (_x, y, _w, height) => {
      if (height <= 0 || currentRow.current !== row) return
      const offset = scrollY.current
      const offScreen = y + height <= offset || y >= offset + vh
      if (!reveal && freeScrollBlock.current === block) scrolledAway.current = offScreen ? row : null
      let scrolledTo: number | null = null
      if (reveal && !held && scrolledAway.current !== row) {
        const target = workoutScrollTarget(offset, vh, y, height, blockY)
        if (target !== null) {
          if (target !== blockY && !keyboardHeightRef.current) freeScrollBlock.current = block
          move(target)
          scrolledTo = target
        }
      }
      const nextHidden = rowHiddenAfterReveal(offset, vh, y, height, scrolledTo) ? rowKey : null
      if (hiddenRowRef.current !== nextHidden) {
        hiddenRowRef.current = nextHidden
        setHiddenRow(nextHidden)
      }
    })
  }, [rowKey, scrollTo])
  const checkRowRef = useRef(checkRow)
  checkRowRef.current = checkRow
  const cancelReveal = useCallback(() => {
    if (revealFrame.current !== null) {
      cancelAnimationFrame(revealFrame.current)
      revealFrame.current = null
    }
  }, [])
  const revealCurrent = useCallback(() => {
    if (revealFrame.current !== null) return
    revealFrame.current = requestAnimationFrame(() => {
      revealFrame.current = null
      const block = currentBlock.current
      if (!block || !content.current) return
      if (freeScrollBlock.current === block) return checkRowRef.current(true)
      block.measureLayout(content.current, (_x, y) => {
        if (currentBlock.current === block) checkRowRef.current(true, y)
      })
    })
  }, [])
  useEffect(() => {
    if (isFocused) revealCurrent()
    else cancelReveal()
    return cancelReveal
  }, [isFocused, rowKey, revealCurrent, cancelReveal])
  // Another set or exercise opens in place in its first frame. A screen that is still being laid out or comes back waits for the frame above.
  useLayoutEffect(() => {
    const key = rowKey ?? currentId
    const opened = openedKey.current !== key
    openedKey.current = key
    const inner = content.current
    const block = currentBlock.current
    const list = scroll.current?.getNativeScrollRef()
    if (!opened || !isFocused || !viewportHeight.current || !inner || !list || !block || adding.current?.block === block) return
    const box = boxIn(block, inner)
    const viewport = heightOf(list)
    if (!box || !viewport) return
    viewportHeight.current = viewport
    const offset = offsetAfterLayout(scrollY.current, viewport, contentHeight.current, heightOf(inner))
    if (offset !== scrollY.current) holdRows()
    scrollY.current = offset
    checkRow(true, freeScrollBlock.current === block ? undefined : box.y, scrollWithLayout)
  }, [isFocused, currentId, rowKey, checkRow, holdRows, scrollWithLayout])
  // Runs in every commit in which an Add set or Add round changes the rows or the panel, so the button never leaves the screen between the new rows and the scroll.
  useLayoutEffect(() => {
    const add = adding.current
    if (add === addDone) adding.current = null
    const inner = content.current
    const block = currentBlock.current
    const list = scroll.current?.getNativeScrollRef()
    if (!add || !inner || !list || block !== add.block) return
    const row = currentRow.current
    const button = boxIn(add.button, inner)
    const rowBox = row ? boxIn(row, inner) : null
    const viewport = heightOf(list)
    if (!button || !viewport) return
    const { nameRow, scrollTo } = addedSetReveal(scrollY.current, viewport, button, rowBox, hiddenRow === rowKey)
    if (nameRow) {
      // The name makes the panel taller, so its own commit measures again.
      adding.current = add
      hiddenRowRef.current = rowKey
      setHiddenRow(rowKey)
      return
    }
    viewportHeight.current = viewport
    addHold.current = row && { row, viewport }
    if (scrollTo === null) return
    if (!keyboardHeightRef.current) freeScrollBlock.current = block
    scrollWithLayout(scrollTo)
  }, [liveSession, rest, hiddenRow, rowKey, addDone, scrollWithLayout])
  const currentRest = rest && rest.sessionId === liveSession?.sessionId ? rest : null
  const toggleSet = guardClosureInteraction(canEditCurrentSession, async (exerciseId: string, setId: string, done: boolean, confirmed = false) => {
    // The field may still show the refused value, so logging would store another one.
    if (done && rejection && hasRejectedSetValue(rejectedEdits, exerciseId, setId)) {
      showRejection(rejection)
      return
    }
    const error = done && liveSession ? setDoneError(liveSession, exerciseId, setId) : null
    if (error) { showDialog('Set not logged', error); return }
    const logged = liveSession?.exercises.find(({ clientId }) => clientId === exerciseId)
    const loggedSet = logged?.sets.find(({ clientId }) => clientId === setId)
    const asking = done && !confirmed && logged && loggedSet && !loggedSet.done
    // shortcut: user exercises have no metadata here, so they are not asked about 0; load it with the session if testers hit it.
    const unweighted = asking && needsWeightConfirm(loggedSet, { exerciseId: logged.exerciseId, exerciseSource: logged.exerciseSource, ...catalogueMeta(logged.exerciseId, logged.exerciseSource) })
    const reference = logged?.clientId === panelExercise?.clientId && history.state.status === 'ready' ? lastSessionBest(history.state.data.sessions) : undefined
    const slip = asking ? weightSlip(loggedSet.weight, reference, state.status === 'ready' ? state.units : 'kg') : null
    const ask = unweighted ? { title: 'No weight entered', message: 'Log this set without weight?', fix: 'Enter weight', log: 'Log without weight' }
      : slip && { ...slip, fix: 'Fix', log: 'Log anyway' }
    if (ask) {
      // Back and the backdrop also run the cancel button; onDismiss follows it in the same tick and undoes both effects.
      askWorkout(ask.title, ask.message, [
        { text: ask.fix, style: 'cancel', onPress: () => { selectMemberSet(exerciseId, setId); setWeightFocus(Date.now()) } },
        { text: ask.log, onPress: () => latestToggle.current(exerciseId, setId, true, true) },
      ], { onDismiss: () => { setManualExercise(manualExercise); setSelectedSet(selectedSet); setWeightFocus(0) } })
      return
    }
    const saved = await setDone(exerciseId, setId, done)
    if (!saved || saved.sessionId !== liveSession?.sessionId) return
    // The set taken back is the one to redo, also when a pair has moved on to the next round.
    if (!done) { changeRest(null); selectMemberSet(exerciseId, setId); return }
    setLogged()
    setLastLogged({ exerciseId, setId, draw: true })
    setSelectedSet(null)
    const after = saved.exercises
    const exerciseIndex = after.findIndex(({ clientId }) => clientId === exerciseId)
    // shortcut: user exercises count as unknown compounds here (120 s); pass their metadata if the rest feels wrong.
    const restSeconds = restAfterSet(after, exerciseIndex, sessionRoles(after), saved.compression?.shortRest === true)
    const completedAt = after[exerciseIndex]!.sets.find(set => set.clientId === setId)?.completedAt
    changeRest(restSeconds > 0 ? { sessionId: saved.sessionId, startedAt: typeof completedAt === 'number' ? completedAt : Date.now(), totalSec: restSeconds } : null)
    // The next exercise waits for "Go to", so the logged set and Undo stay on screen; a pair or circuit moves on by itself.
    // Inside an open round the next member takes the screen, even if this one was picked with Go to.
    const partner = nextGroupMember(after, exerciseIndex)
    if (partner !== null && partner !== exerciseIndex) setManualExercise({ sessionId: liveSession.sessionId, id: after[partner]!.clientId })
    else if (after[exerciseIndex]!.sets.every((set) => set.done)) setManualExercise({ sessionId: liveSession.sessionId, id: exerciseId })
  })
  // The dialog answers later; it must use the session and lock state of that moment, not of when it opened.
  const latestToggle = useRef(toggleSet)
  latestToggle.current = toggleSet
  // The keyboard opens only once the dialog's window has handed focus back (AppState "focus" on Android); a field that
  // kept focus with the keyboard hidden needs a blur to raise it again.
  useEffect(() => {
    if (!weightFocus) return
    const raise = () => { weightInput.current?.blur(); weightInput.current?.focus() }
    const frame = requestAnimationFrame(raise)
    const back = AppState.addEventListener('focus', () => { back.remove(); if (!Keyboard.isVisible()) raise() })
    const shown = Keyboard.addListener('keyboardDidShow', () => back.remove())
    return () => { cancelAnimationFrame(frame); back.remove(); shown.remove() }
  }, [weightFocus])
  const liveSessionId = liveSession?.sessionId
  useEffect(() => {
    if (!isFocused || !liveSessionId) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => { router.navigate('/dashboard'); return true })
    return () => back.remove()
  }, [isFocused, liveSessionId, router])
  const panelVisible = panelExercise && !sessionLocked
  // A set or exercise added after the session's last open set was logged brings back the rest after that set.
  const resumeRest = () => {
    if (!liveSession || getRest()) return
    if (restHandled?.sessionId === liveSession.sessionId && latestLoggedAt(liveSession.exercises) <= restHandled.at) return
    const resumed = resumedRest(liveSession.exercises, sessionRoles(liveSession.exercises), liveSession.compression?.shortRest === true, Date.now())
    if (resumed) changeRest({ sessionId: liveSession.sessionId, ...resumed })
  }
  const panelEditing: EditingActions = {
    updateSet: guardClosureInteraction(canEditCurrentSession, updateSet),
    adjustSet: guardClosureInteraction(canEditCurrentSession, adjustSet),
    applyOverload: guardClosureInteraction(canEditCurrentSession, applyOverload),
    prefillSets: guardClosureInteraction(canEditCurrentSession, prefillSets),
    prefillWeights: guardClosureInteraction(canEditCurrentSession, prefillWeights),
    setDone: toggleSet,
    addSets: guardClosureInteraction(canEditCurrentSession, async (exerciseIds: string[], button: View | null) => {
      const add = button && { button, block: currentBlock.current }
      adding.current = add
      setStill(false)
      resumeRest()
      await Promise.all(exerciseIds.map((id) => addSet(id)))
      setAddDone(add)
    }),
    removeSet: (exerciseId, set) => {
      const remove = guardClosureInteraction(canEditCurrentSession, () => { setStill(false); removeSet(exerciseId, set.clientId) })
      if (!set.done && !set.weight.trim() && !set.reps.trim()) return remove()
      askWorkout('Remove set?', removeSetMessage(set.done), [
        { text: 'Keep', style: 'cancel' },
        { text: 'Remove set', style: 'destructive', onPress: remove },
      ])
    },
    addExercise: guardClosureInteraction(canEditCurrentSession, (exerciseId: string, name: string, source: ExerciseSource) => { resumeRest(); return addExercise(exerciseId, name, source) }, ''),
    removeExercise: guardClosureInteraction(canEditCurrentSession, removeExercise),
    replaceExercise: guardClosureInteraction(canEditCurrentSession, replaceExercise, ''),
  }
  const allSets = session?.exercises.flatMap((exercise) => exercise.sets) ?? []
  const sessionSetCount = { done: allSets.filter((set) => set.done).length, total: allSets.length }
  // Train's request opens the sheet of the session it showed, if sets are left, once this screen settles; either way it is used up.
  const cutTaken = isFocused && settled ? cutRequest : null
  if (cutTaken !== null && cutTaken === liveSession?.sessionId && sessionSetCount.total > sessionSetCount.done && cutFor !== cutTaken) setCutFor(cutTaken)
  useEffect(() => { if (cutTaken !== null) requestCut(null) }, [cutTaken])
  const cutOpen = cutFor !== null && cutFor === liveSession?.sessionId
  // The saved workout replaces this screen; it stays blank under the summary's entering animation too.
  const hideSaved = handingOff || (!isFocused && completed?.action === 'finish')
  const emptyView = state.status === 'empty' ? emptySessionView(closure) : null
  const closureNotice = closure && <ClosureNotice closure={closure} savingInButton={!!liveSession || emptyView === 'saving'} onRetry={retryClosure} onDismiss={dismissClosure} onSignIn={() => void doLogout()} />
  const syncNotice = state.status === 'ready' && syncProblem && <View pointerEvents={sessionLocked ? 'none' : 'auto'} accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.syncNotice, styles.syncRow]}>
    <View style={styles.flex}>
      <Text style={styles.syncTitle}>{state.syncStatus === 'conflict'
        ? state.conflict === 'closed' ? 'Workout closed elsewhere' : state.conflict === 'replaced' ? 'A different workout is active' : 'Workout changed elsewhere'
        : state.syncStatus === 'failed' ? 'Sync paused' : 'Device save failed'}</Text>
      <Text style={styles.syncCopy}>{rejection
        ? rejection + (retrySync ? ' Retry only syncs earlier edits.' : state.syncStatus === 'conflict' ? ' “Use latest” discards local edits.' : '')
        : state.syncStatus === 'conflict' ? 'Your local edits are preserved. Review them, or use the latest server state.'
          : state.syncStatus === 'failed' ? 'Your edits are preserved on this device. Retry when connected.'
            : 'Your workout is on this device. Retry to finish syncing.'}</Text>
    </View>
    {retrySync && <Pressable accessibilityRole="button" onPress={retrySync} style={styles.syncAction}><Text style={styles.syncActionText}>Retry</Text></Pressable>}
    {state.syncStatus === 'conflict' && <Pressable accessibilityRole="button" onPress={confirmDiscardLocal} style={styles.syncAction}><Text style={styles.syncActionText}>Use latest</Text></Pressable>}
    {rejectedEdits && <Pressable accessibilityRole="button" accessibilityHint="Continue without the unsaved changes" onPress={() => { Keyboard.dismiss(); active.dismissRejectedEdits(rejectedEdits) }} style={styles.syncAction}><Text style={styles.syncActionText}>Dismiss</Text></Pressable>}
  </View>
  const syncLine = state.status === 'ready' && !rejectedEdits && (state.syncStatus === 'saving' || (state.syncStatus === 'local' && !state.stale)) &&
    <Text accessibilityLiveRegion="polite" style={styles.syncInline}>{state.syncStatus === 'saving' ? 'Syncing…' : 'Saved on device'}</Text>
  const selectSet = (setId: string) => { if (currentId) { keepTick(); setSelectedSet({ exerciseId: currentId, setId }) } }
  const closureActionable = closure.status !== 'ready' && closure.status !== 'loading' && closure.status !== 'submitting'
  const finishTransition = finishTransitionView({
    hasLiveSession: !!liveSession,
    closureStatus: closure.status,
    closureIntentAction: closure.status === 'submitting' ? closure.intent.action : null,
    completedAction: completed?.action ?? null,
    hideSaved,
    activeStatus: state.status,
  })
  const hideChrome = !liveSession && !closureActionable && (state.status === 'loading' || enteringTrain || hideSaved || finishTransition !== 'none')

  return (
    <HeaderScreen pointerEvents={isFocused ? 'auto' : 'none'} barColor={finishTransition !== 'none' ? colors.surface : liveSession || hideChrome ? colors.background : colors.surface}>
      {state.status === 'ready' && !sessionClosed && !resumePrompt ? (
        <View style={styles.lifecycleBar}>
          <Image source={sessionLight} fadeDuration={0} resizeMode="stretch" style={styles.beam} />
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.headerFade]} />
          <View style={[styles.lifecycleBarInner, compact && styles.compactBar]}>
            <Pressable accessibilityRole="button" accessibilityLabel="Back to Train" accessibilityHint="Your workout keeps running" onPress={() => router.navigate('/dashboard')} style={styles.backButton}>
              <Svg accessibilityElementsHidden height={20} width={20} viewBox="0 0 24 24"><Path d="m15 18-6-6 6-6" fill="none" stroke={colors.text} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="More workout options" onPress={() => setSheet('options')} style={styles.sessionLabel}>
              <View style={[styles.sessionSummary, width <= 370 * fontScale && styles.stackedSummary]}>
                <Text numberOfLines={1} style={styles.minimizeText}>{state.session.label?.trim() || 'Workout'}</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.minimizeHint}><Elapsed session={state.session} />{panelExercise && currentSetIndex >= 0 ? `   /   ${panelPosition}` : ''}</Text>
              </View>
              <Icon name="chevron-down" size={14} color={colors.secondary} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Finish workout" disabled={locked} onPress={finish}
              style={({ pressed }) => [styles.finishButton, locked && styles.buttonDisabled, pressed && styles.buttonPressed]}>
              <Text accessibilityLiveRegion="polite" style={styles.finishButtonText}>{closure.status === 'submitting' ? closure.intent.action === 'finish' ? 'Saving…' : 'Discarding…' : loggingAllNow ? 'Saving…' : 'Finish'}</Text>
            </Pressable>
          </View>
          {panelExercise && <View style={[styles.exerciseHeadRow, compact && styles.compactHead]}>
            <Text accessibilityRole="header" textBreakStrategy="simple" numberOfLines={2} adjustsFontSizeToFit style={[styles.exerciseName, panelExercise.name.length > 19 && styles.longName]}>{panelExercise.name}</Text>
            <MoreButton label={`More for ${panelExercise.name}`} onPress={() => exerciseMore(panelExercise)} />
          </View>}
        </View>
      ) : hideChrome ? null : (
        <HistoryHeader />
      )}
      {state.status === 'ready' && liveSession && <>
        {closureNotice}
        {replacementLocked && <View accessibilityRole="alert" style={styles.syncNotice}><Text style={styles.syncCopy}>{launch?.state.message ?? 'Replacing workout…'}</Text>{launch?.state.status !== 'starting' && <Pressable accessibilityRole="button" onPress={() => void launch?.retry()} style={styles.syncAction}><Text style={styles.syncActionText}>Check replacement</Text></Pressable>}</View>}
        <View pointerEvents={sessionLocked ? 'none' : 'auto'}>
          {state.stale && !syncProblem && (
            <Delayed ms={1500}><View style={[styles.staleNotice, compact && styles.compactStaleNotice]}>
              <Text style={styles.staleTitle}>Saved on this device</Text>
              <Text style={styles.staleCopy}>This may be out of date. Reconnect to confirm the workout is still active.</Text>
            </View></Delayed>
          )}

          {syncNotice}

          {liveSession.exercises.length > 0 ? <View style={styles.sessionTop}>
            <View style={styles.progressRow}>
              {planDayAt >= 0 && <Pressable accessibilityRole="button" onPress={() => setSheet('plan')} style={styles.planTrigger}><Text style={styles.planTriggerText}>Plan</Text></Pressable>}
              <View style={styles.flex}>
                <Text style={styles.minimizeHint}>{sessionSetCount.done} of {sessionSetCount.total} {pluralize(sessionSetCount.total, 'set', 'sets')}</Text>
                {syncLine}
              </View>
              <SessionTimeLine session={liveSession} userExercises={userExercises} onOpen={() => setCutFor(liveSession.sessionId)} />
            </View>
            <SetProgress exercises={liveSession.exercises} />
          </View> : syncLine}
        </View>
      </>}
      <View style={styles.flex} onLayout={({ nativeEvent }) => setBodyHeight((current) => (current === nativeEvent.layout.height ? current : nativeEvent.layout.height))}>
      <ScrollView style={styles.flex}
        ref={scroll} innerViewRef={content}
        contentContainerStyle={[styles.sessionContent, panelVisible ? styles.sessionContentPanel : !liveSession && { paddingBottom: 32 }]}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={16}
        maintainVisibleContentPosition={scrollWithAnchor}
        onContentSizeChange={(_width, height) => { contentHeight.current = height }}
        onScrollBeginDrag={() => { cancelReveal(); adding.current = null; addHold.current = null; freeScrollBlock.current = currentBlock.current }}
        onScroll={(event) => { scrollY.current = event.nativeEvent.contentOffset.y; checkRow(false) }}
        onLayout={({ nativeEvent }) => {
          const next = nativeEvent.layout.height
          if (viewportHeight.current === next) return
          viewportHeight.current = next
          revealCurrent()
        }}
      >
      <ScrollAnchor top={pushed} />
      {logoutError && <Text accessibilityLiveRegion="polite" style={styles.logoutError}>{logoutError}</Text>}

      {state.status === 'loading' && (
        <Delayed ms={500}><View accessibilityLiveRegion="polite" style={styles.centerState}>
          <View style={[styles.brandMark, styles.loaderMark]}><BrandMark width={26} /></View>
          <Text style={styles.stateTitle}>Checking your session…</Text>
        </View></Delayed>
      )}

      {state.status === 'cache-miss' && (
        <View style={styles.centerState}>
          <Text accessibilityRole="header" style={styles.stateTitle}>Checking your session…</Text>
          <Text style={styles.stateCopy}>Waiting for confirmation. If you are offline, reconnect to load your session.</Text>
          <ActionButton label="Retry" onPress={retry} secondary />
        </View>
      )}

      {!liveSession && closureNotice}

      {emptyView === 'saving' && closure.status === 'submitting' && finishTransition === 'none' && (
        <View accessibilityLiveRegion="polite" style={styles.centerState}>
          <ActivityIndicator color={colors.accent} />
          <Text accessibilityRole="header" style={styles.stateTitle}>{closure.intent.action === 'finish' ? 'Saving workout…' : 'Discarding workout…'}</Text>
        </View>
      )}

      {finishTransition !== 'none' && <WorkoutResultSkeleton padded status={finishTransition === 'saving' ? 'Saving workout…' : undefined} />}

      {emptyView === 'empty' && !enteringTrain && !hideSaved && (
        <View style={styles.centerState}>
          <Text accessibilityRole="header" style={styles.stateTitle}>{completed?.action === 'finish' ? 'Workout saved' : completed ? 'Workout discarded' : 'No workout in progress'}</Text>
          <Text style={styles.stateCopy}>{completed?.action === 'finish' ? 'Your saved workout is ready in History.' : 'Start a workout from Train whenever you are ready.'}</Text>
          <ActionButton label="History" onPress={() => router.push('/history')} secondary />
          <ActionButton label="Train" onPress={() => router.navigate('/dashboard')} secondary />
        </View>
      )}

      {sessionClosed && !hideSaved && (
        <View style={styles.centerState}>
          <Text accessibilityRole="header" style={styles.stateTitle}>Workout saved</Text>
          <Text style={styles.stateCopy}>Your completed session is ready in History.</Text>
          <ActionButton label="History" onPress={() => router.push('/history')} secondary />
          <ActionButton label="Train" onPress={() => router.navigate('/dashboard')} secondary />
        </View>
      )}

      {state.status === 'error' && (
        <View style={styles.centerState}>
          <Text accessibilityRole="header" style={styles.stateTitle}>Session unavailable</Text>
          <Text accessibilityLiveRegion="polite" style={styles.error}>{state.message}</Text>
          <ActionButton label="Retry" onPress={retry} secondary />
        </View>
      )}

        {resumePrompt && session && (
          <View style={styles.resumePanel}>
            {syncNotice}
            <Text style={styles.resumeEyebrow}>Active session</Text>
            <Text accessibilityRole="header" style={styles.resumeTitle}>Resume an old session?</Text>
            <Text style={styles.resumeCopy}>You have an active session from {getStaleSessionAgeLabel(session.startedAt)} ago. Resume your exercises with a refreshed timer, or discard the session and start again.</Text>
            <View style={styles.resumeActions}>
              <ActionButton label="Continue" disabled={sessionLocked} onPress={guardClosureInteraction(canEditCurrentSession, () => { dismissClosure(); refreshStart() })} />
              <ActionButton label="Discard and start again" disabled={sessionLocked} onPress={discardOld} secondary />
            </View>
          </View>
        )}
      {state.status === 'ready' && liveSession && (
        <View pointerEvents={sessionLocked ? 'none' : 'auto'}>
          <WorkoutLedger key={liveSession.sessionId} uid={user.uid} session={liveSession} units={state.units} sessionKey={sessionKey} history={history} currentIndex={panelIndex} panelSet={currentSetIndex}
            onGoTo={goToExercise} onSelectSet={selectSet} onSelectMemberSet={selectMemberSet} onCurrentLayout={revealCurrent} bodyHeight={bodyHeight} blockRef={currentBlock} rowRef={currentRow} onRemoveExercise={exerciseMore} picking={picking}
            onPicking={open => setPicker(open ? { sessionId: liveSession.sessionId } : null)} targets={targets} planPending={!!templateId && templates.state.status === 'loading' && !sessionPlan} replacing={replacing}
            onReplaced={(exerciseId, replacementId) => setManualExercise((current) => current?.id === exerciseId ? { ...current, id: replacementId } : current)} drawnSetId={lastLogged?.draw ? lastLogged.setId : null} motion={reduceMotion !== false ? 'off' : still ? 'still' : 'slide'} editing={panelEditing} />
        </View>
      )}
      </ScrollView>
      {panelVisible && <SetPanel exercise={panelExercise} setIndex={currentSetIndex} letter={panelLetter} backTo={backTo} rowHidden={hiddenRow !== null && hiddenRow === rowKey} units={state.status === 'ready' ? state.units : 'kg'}
        rejectedEdits={rejectedEdits} inset={insets.bottom} weightRef={weightInput} finishing={closure?.status === 'submitting'}
        nextName={nextExerciseIndex >= 0 ? liveSession?.exercises[nextExerciseIndex]?.name ?? null : null}
        editing={panelEditing}
        hint={<ProgressionHint key={panelExercise.clientId} history={history} exercise={panelExercise} metadata={metadata}
          target={target} lowReadiness={lowReadiness} units={state.status === 'ready' ? state.units : 'kg'} editing={panelEditing} />}
        rest={currentRest && <RestBar rest={currentRest} label={setPanelRestLabel(panelExercise.sets[currentSetIndex], currentSetIndex)}
          onSkip={() => {
            restHandled = { sessionId: currentRest.sessionId, at: Date.now() }
            changeRest(null)
          }} />}
        onLog={() => { const set = panelExercise.sets[currentSetIndex]; Keyboard.dismiss(); if (set) toggleSet(panelExercise.clientId, set.clientId, true) }}
        onClearSelection={() => { if (back && back.exerciseIndex !== panelIndex && liveSession) goToExercise(exerciseIdentity(liveSession.exercises[back.exerciseIndex]!, back.exerciseIndex)); else setSelectedSet(null) }}
        onNext={() => { const next = liveSession?.exercises[nextExerciseIndex]; if (next) goToExercise(exerciseIdentity(next, nextExerciseIndex)) }}
        onFinish={finish} />}
      </View>
      {sheet === 'plan' && liveSession && sessionPlan && planDayAt >= 0 && <BottomSheet title={planDayName(sessionPlan, planDayAt)}
        subtitle={sessionPlan.days.length > 1 ? `${sessionPlan.name} · Day ${planDayAt + 1} of ${sessionPlan.days.length}` : undefined} onClose={() => setSheet(null)}>
        {() => <>
          <Text style={styles.sheetCopy}>Plan · {sourceDay?.reduce((sum, item) => sum + item.sets, 0)} sets</Text>
          <PlanDay uid={user.uid} exercises={sessionPlan.days[planDayAt]!.exercises} units={state.status === 'ready' ? state.units : 'kg'} />
          <Text style={styles.sheetCopy}>This workout · {sessionSetCount.done} of {sessionSetCount.total} sets logged</Text>
        </>}
      </BottomSheet>}
      {sheet && sheet !== 'plan' && liveSession && <BottomSheet title={sheet === 'type' ? 'Session type' : 'Workout options'} onClose={() => setSheet(null)}>
        {(close) => sheet === 'type' ? WORKOUT_LABELS.map((label) => <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: liveSession.label === label }}
          onPress={() => { guardClosureInteraction(canEditCurrentSession, () => setLabel(liveSession.label === label ? '' : label))(); setSheet('options') }}
          style={({ pressed }) => [styles.sheetRow, pressed && styles.headingPressed]}>
          <Text style={styles.sheetRowText}>{label}</Text>{liveSession.label === label && <Icon name="check" size={16} color={colors.textStrong} />}
        </Pressable>) : <>
          <SheetAddExercise session={liveSession} onPress={() => close(() => setPicker({ sessionId: liveSession.sessionId }))} />
          <Pressable accessibilityRole="button" onPress={() => setSheet('type')} style={({ pressed }) => [styles.sheetRow, pressed && styles.headingPressed]}>
            <Text style={[styles.sheetRowText, styles.flex]}>Session type</Text><Text style={styles.sheetRowMeta}>{liveSession.label || 'None'}</Text><Icon name="chevron-right" size={16} />
          </Pressable>
          <View style={styles.sheetRule} />
          <Pressable accessibilityRole="button" disabled={locked} onPress={() => close(discard)} style={({ pressed }) => [styles.sheetRow, pressed && styles.headingPressed]}>
            <Text style={styles.sheetRowQuiet}>Discard workout</Text><Icon name="trash" size={16} />
          </Pressable>
        </>}
      </BottomSheet>}
      {cutOpen && liveSession && <BottomSheet title="Shorten" onClose={() => setCutFor(null)}>
        {(close) => <SessionCut uid={user.uid} session={liveSession} disabled={locked} onCut={cutRest} onFinish={finish} close={close} />}
      </BottomSheet>}
      {menuExercise && liveSession && <BottomSheet title={menuExercise.name} onClose={() => setExerciseMenu(null)}>
        {(close) => <>
          <Pressable accessibilityRole="button" onPress={() => close(() => setPicker({ sessionId: liveSession.sessionId, replaceId: menuExercise.clientId }))} style={({ pressed }) => [styles.sheetRow, pressed && styles.headingPressed]}>
            <Text style={[styles.sheetRowText, styles.flex]}>Replace</Text><Icon name="arrow-left-right" size={16} />
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => close(() => removePanelExercise(menuExercise))} style={({ pressed }) => [styles.sheetRow, pressed && styles.headingPressed]}>
            <Text style={[styles.sheetRowQuiet, styles.flex]}>Remove exercise</Text><Icon name="trash" size={16} />
          </Pressable>
        </>}
      </BottomSheet>}
      {finishPrompt && finishPrompt.sessionId === sessionId && <BottomSheet title="Finish workout?" onClose={() => setFinishPrompt(null)}>
        {(close) => <>
          <Text style={styles.sheetCopy}>{loggedSets
            ? `${loggedSets} ${pluralize(loggedSets, 'set', 'sets')} logged, ${finishSets.length - loggedSets} not logged. Only logged sets are saved.`
            : 'No sets are marked complete.'}</Text>
          <Pressable accessibilityRole="button" disabled={sessionLocked} onPress={() => close(() => loggedSets ? startClosure('finish', finishPrompt) : logAllAndFinish(finishPrompt))}
            style={({ pressed }) => [styles.sheetAction, styles.buttonPrimary, styles.buttonFlat, sessionLocked && styles.buttonDisabled, pressed && styles.buttonPressed]}>
            <Text style={styles.buttonText}>{loggedSets ? 'Save' : 'Log'} {finishCount} {pluralize(finishCount, 'set', 'sets')} and finish</Text>
          </Pressable>
          {!loggedSets && <Pressable accessibilityRole="button" disabled={sessionLocked} onPress={() => close(() => startClosure('discard', finishPrompt))} style={({ pressed }) => [styles.sheetAction, styles.sheetActionQuiet, pressed && styles.buttonPressed]}>
            <Text style={[styles.buttonText, styles.buttonSecondaryText]}>Discard session</Text>
          </Pressable>}
          <Pressable accessibilityRole="button" onPress={() => close()} style={({ pressed }) => [styles.sheetAction, styles.sheetActionQuiet, pressed && styles.buttonPressed]}>
            <Text style={[styles.buttonText, styles.buttonSecondaryText]}>Keep training</Text>
          </Pressable>
        </>}
      </BottomSheet>}
      {!liveSession && !hideChrome && <BottomNavigation />}
    </HeaderScreen>
  )
}

export default function IndexScreen() {
  const { user, startupError } = useAuthRuntime()
  useEffect(() => { if (startupError || user === null) revealApp() }, [startupError, user])

  if (user && !startupError) return <SessionScreen key={user.uid} user={user} />
  return (
    <SafeAreaView edges={['bottom']} style={styles.safeArea}>
      <StatusBar style="light" />
      {startupError ? (
        <View style={styles.centerState}>
          <Text accessibilityRole="header" style={styles.stateTitle}>App configuration unavailable</Text>
          <Text style={styles.stateCopy}>Rebuild this client with an explicit Firebase backend.</Text>
        </View>
      ) : user === undefined ? (
        <View style={styles.centerState}>
          <View style={[styles.brandMark, styles.loaderMark]}><BrandMark width={26} /></View>
          <Text style={styles.stateTitle}>Restoring sign-in…</Text>
        </View>
      ) : <LoginForm />}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  backButton: { alignItems: 'center', height: 44, justifyContent: 'center', marginLeft: -16, width: 44 },
  listRow: { alignItems: 'center', flexDirection: 'row', gap: 8, minHeight: 44 },
  listName: { color: colors.text, flex: 1, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 17, letterSpacing: -0.5 },
  listNameDone: { color: colors.muted },
  listMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] },
  listAdd: { alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 8, paddingHorizontal: 14, borderRadius: 10, backgroundColor: colors.surfaceRaised, minHeight: 46 },
  group: { gap: 2, paddingVertical: 6 },
  groupRows: { gap: 2 },
  pairDone: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  pairDoneLabel: { fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14, color: colors.text },
  groupMember: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: 48 },
  groupLetter: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 14, width: 16 },
  groupMemberName: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 16 },
  rowMarker: { bottom: 0, left: 0, position: 'absolute', top: 0, width: 1 },
  roundRest: { alignItems: 'center', flexDirection: 'row', gap: 8, height: 22, paddingLeft: 44 },
  roundRestText: { color: colors.mutedSoft, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, fontVariant: ['tabular-nums'] },
  roundRestRule: { backgroundColor: colors.line, flex: 1, height: StyleSheet.hairlineWidth },
  safeArea: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  brandMark: {
    alignItems: 'center',
    backgroundColor: 'rgba(20, 17, 16, 0.68)',
    borderColor: 'rgba(244, 238, 232, 0.18)',
    borderRadius: 8,
    borderWidth: 1,
    boxShadow: '0 4px 8px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.16)',
    experimental_backgroundImage: 'linear-gradient(180deg, rgba(255, 255, 255, 0.14), rgba(255, 255, 255, 0.045))',
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  // Same box as the web loader (.puls-loader).
  loaderMark: { height: 44, width: 44 },
  passwordRow: { marginTop: 23, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  forgot: { marginVertical: -11 },
  reset: { color: colors.accent },
  eye: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
  legal: { marginTop: 17 },
  policy: { color: colors.text, textDecorationLine: 'underline', fontFamily: 'InstrumentSans_500Medium' },
  loginNotice: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20, marginTop: 10 },
  submit: { marginTop: 32 },
  authAlt: { marginTop: 'auto', paddingTop: 24, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  altText: { fontFamily: 'InstrumentSans_400Regular' },
  button: { alignItems: 'center', borderRadius: 8, justifyContent: 'center', minHeight: 48, marginTop: 15, paddingHorizontal: 18 },
  buttonPrimary: {
    backgroundColor: colors.primaryEnd,
    boxShadow: '0 6px 8px rgba(244, 238, 232, 0.108), inset 0 1px 0 rgba(255, 255, 255, 0.18)',
    experimental_backgroundImage: primaryGradient,
  },
  buttonFlat: { boxShadow: [] },
  buttonSecondary: { backgroundColor: colors.surfaceRaised, borderColor: colors.lineStrong, borderWidth: 1, minWidth: 140 },
  buttonDisabled: { opacity: 0.55 },
  buttonPressed: { opacity: 0.82 },
  buttonText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_700Bold', fontSize: 14 },
  buttonSecondaryText: { color: colors.text },
  error: { color: colors.accent, fontFamily: 'InstrumentSans_500Medium', fontSize: 14, lineHeight: 20, marginTop: 6 },
  sessionContent: {
    flexGrow: 1,
    paddingBottom: 128,
  },
  beam: { position: 'absolute', top: 0, width: '100%', height: '100%' },
  headerFade: { experimental_backgroundImage: `linear-gradient(180deg, transparent 62%, ${colors.background} 100%)` },
  sessionLabel: { flex: 1, minHeight: 44, flexDirection: 'row', gap: 9, alignItems: 'center' },
  sessionSummary: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 9 },
  stackedSummary: { flexDirection: 'column', alignItems: 'flex-start', gap: 0 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  longName: { fontSize: 29, lineHeight: 34, letterSpacing: -1.2 },
  lifecycleBar: { backgroundColor: colors.background, zIndex: 4 },
  compactBar: { minHeight: 44 },
  compactHead: { paddingBottom: 0 },
  lifecycleBarInner: { alignItems: 'center', flexDirection: 'row', minHeight: 66, paddingHorizontal: 20 },
  logoutError: { color: colors.warning, fontFamily: 'InstrumentSans_500Medium', fontSize: 13, lineHeight: 19, paddingHorizontal: 16, paddingVertical: 10 },
  centerState: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 420, paddingHorizontal: 20, gap: 12 },
  stateTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 22, textAlign: 'center' },
  stateCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15, lineHeight: 22, textAlign: 'center' },
  elapsed: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 20, lineHeight: 28, fontVariant: ['tabular-nums'] },
  sheetRow: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between', minHeight: 50 },
  sheetRowText: { color: colors.text, flexShrink: 1, fontFamily: 'InstrumentSans_400Regular', fontSize: 15.5 },
  sheetRowCurrent: { fontFamily: 'InstrumentSans_600SemiBold' },
  sheetRowMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13.5, fontVariant: ['tabular-nums'] },
  sheetRowQuiet: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15.5 },
  sheetRule: { height: 1, marginHorizontal: -20, marginTop: 12, marginBottom: 4, backgroundColor: 'rgba(255, 255, 255, 0.07)' },
  sheetCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14.5, lineHeight: 21, paddingBottom: 6 },
  sheetAction: { alignItems: 'center', borderRadius: 12, justifyContent: 'center', minHeight: 52, marginTop: 8, paddingHorizontal: 18 },
  sheetActionQuiet: { backgroundColor: colors.surfaceHigh },
  syncInline: { color: colors.mutedSoft, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 11, lineHeight: 16 },
  previewCopy: { color: colors.mutedSoft, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, textAlign: 'center', paddingVertical: 8 },
  lookupText: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 18 },
  lookupAction: { minHeight: 44, justifyContent: 'center' },
  setCellDone: { opacity: 0.7 },
  staleNotice: { backgroundColor: colors.surface, borderColor: colors.lineStrong, borderWidth: 1, borderRadius: 16, marginHorizontal: 16, marginTop: 14, paddingHorizontal: 12, paddingVertical: 10 },
  compactStaleNotice: { marginTop: 4, paddingVertical: 6 },
  staleTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 13 },
  staleCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 17, marginTop: 3 },
  syncNotice: { borderBottomColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth, marginHorizontal: 16, paddingHorizontal: 4, paddingVertical: 10 },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  syncTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 13, lineHeight: 18 },
  syncCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 12, lineHeight: 17, marginTop: 2 },
  syncAction: { justifyContent: 'center', minHeight: 44, minWidth: 44 },
  syncActionText: { color: colors.accentText, fontFamily: 'InstrumentSans_700Bold', fontSize: 12 },
  scrollAnchor: { bottom: 0, left: 0, position: 'absolute', width: 1 },
  exerciseStack: { paddingHorizontal: 20, paddingTop: 4 },
  exerciseCard: { paddingBottom: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  exerciseHeadRow: { alignItems: 'center', flexDirection: 'row', gap: 6, paddingHorizontal: 20, paddingBottom: 7 },
  exerciseRemove: { alignItems: 'center', justifyContent: 'center', width: 44, height: 44, marginTop: -4, marginRight: -12, borderRadius: 10 },
  headingPressed: { opacity: 0.72 },
  exerciseName: { color: colors.text, flex: 1, fontFamily: 'InstrumentSans_700Bold', fontSize: 39, lineHeight: 46, letterSpacing: -1.95, textShadowColor: colors.background, textShadowRadius: 8 },
  exercisePositionRow: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', gap: 4, marginVertical: -12, minHeight: 44 },
  exercisePosition: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20 },
  hint: { alignItems: 'center', flexDirection: 'row', gap: 4, minHeight: 44, marginBottom: 4 },
  hintText: { color: colors.muted, flex: 1, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  hintApply: { height: 44, justifyContent: 'center', paddingHorizontal: 12 },
  hintApplyText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14 },
  hintClose: { alignItems: 'center', height: 44, justifyContent: 'center', marginRight: -12, width: 44 },
  upNext: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 14, marginBottom: 2, marginTop: 12 },
  upNextHead: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  cutTrigger: { justifyContent: 'center', marginRight: -4, marginTop: 10, minHeight: 44, paddingHorizontal: 4 },
  cutTriggerText: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  upNextRow: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 44 },
  upNextName: { color: colors.text, flex: 1, fontFamily: 'InstrumentSans_400Regular', fontSize: 14.5 },
  upNextTarget: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] },
  sessionTop: { paddingHorizontal: 20 },
  band: { height: 176, left: 0, position: 'absolute', right: 0, top: -64 },
  bandImage: { height: '100%', opacity: 0.7, resizeMode: 'cover', width: '100%' },
  bandFade: { ...StyleSheet.absoluteFill, experimental_backgroundImage: `linear-gradient(180deg, ${colors.background}8c, ${colors.background})` },
  segs: { flexDirection: 'row', gap: 4, marginBottom: 14 },
  seg: { backgroundColor: 'rgba(255, 255, 255, 0.12)', borderRadius: 2, flex: 1, height: 3, overflow: 'hidden' },
  segCurrent: { backgroundColor: 'rgba(244, 238, 232, 0.36)' },
  segFill: { backgroundColor: colors.seam, height: '100%' },
  sessionContentPanel: { paddingBottom: 0 },
  panel: { backgroundColor: colors.backgroundElevated, paddingHorizontal: 20, paddingTop: 3, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  panelStatus: { alignItems: 'center', flexDirection: 'row', marginBottom: 0, minHeight: 44 },
  panelStatusText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15 },
  panelNums: { alignItems: 'center', flexDirection: 'row', gap: 10, marginBottom: 10 },
  panelNum: { alignItems: 'center', flex: 1, flexDirection: 'row', minHeight: 69, backgroundColor: colors.surfaceRaised, borderRadius: 13 },
  panelValue: { alignItems: 'center', flex: 1, minWidth: 0 },
  panelInputBox: { width: '100%' },
  panelInput: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 26, fontVariant: ['tabular-nums'], letterSpacing: -0.42, minHeight: 44, minWidth: 0, padding: 0, textAlign: 'center', width: '100%' },
  // The hairline between value and unit marks the value as typeable; it brightens while typing.
  panelUnit: { color: colors.secondary, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, marginTop: -4, marginBottom: 6 },
  panelUnitTyping: { color: colors.text },
  panelStep: { alignItems: 'center', justifyContent: 'center', minHeight: 60, width: 42, borderRadius: 12 },
  panelStepText: { fontFamily: 'InstrumentSans_400Regular', fontSize: 24, color: colors.secondary },
  panelAction: { alignItems: 'center', backgroundColor: colors.accent, borderRadius: 14, minHeight: 54, justifyContent: 'center' },
  panelActionText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 17 },
  panelActionQuiet: { backgroundColor: colors.surfaceHigh },
  panelActionQuietText: { color: colors.text },
  restTrack: { height: 2, left: -20, right: -20, top: -4, position: 'absolute' },
  restFill: { backgroundColor: colors.seam, height: '100%' },
  restLabel: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, marginRight: 8 },
  restValue: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 25, fontVariant: ['tabular-nums'], letterSpacing: -0.6 },
  restAction: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  restAddTime: { marginLeft: 8 },
  restActionText: { color: colors.secondary, fontFamily: 'InstrumentSans_500Medium', fontSize: 15, backgroundColor: colors.surfaceHigh, borderRadius: 10, paddingHorizontal: 13, paddingVertical: 7 },
  setGrid: { alignItems: 'center', flexDirection: 'row', marginHorizontal: -10, minHeight: 44 },
  setHeaderGrid: { minHeight: 35 },
  setHeaderCentered: { textAlign: 'center' },
  setValues: { alignItems: 'center', flex: 2, flexDirection: 'row', minHeight: 44 },
  setValue: { flex: 1, minWidth: 0 },
  setToday: { color: colors.secondary, fontFamily: 'InstrumentSans_500Medium', fontSize: 16, fontVariant: ['tabular-nums'] },
  setTodayDone: { color: colors.text },
  setTodayCurrent: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 21 },
  setToggleColumn: { width: 58, flexShrink: 0 },
  // Proportional bases preserve CSS .9fr/1fr sizing even at the weight column minimum.
  setTrailingColumn: { width: 44, flexShrink: 0 },
  setTouchTarget: { alignItems: 'center', height: 44, justifyContent: 'center' },
  setHeaderCell: { color: colors.secondary, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  setToggle: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 16, lineHeight: 24, textAlign: 'center', width: 44 },
  setToggleCurrent: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold' },
  setCellMuted: { color: colors.secondary, fontFamily: 'InstrumentSans_400Regular', fontSize: 16, fontVariant: ['tabular-nums'] },
  setCellValue: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'], lineHeight: 44, textAlign: 'center' },
  setCellCurrent: { borderBottomColor: colors.lineStrong, borderBottomWidth: StyleSheet.hairlineWidth },
  setStepperPressed: { backgroundColor: 'rgba(244, 238, 232, 0.072)', opacity: 0.9 },
  addSetButton: { alignItems: 'flex-start', borderRadius: 8, justifyContent: 'center', minHeight: 44 },
  addSetContent: { alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'center' },
  addSetText: { color: colors.secondary, fontFamily: 'InstrumentSans_500Medium', fontSize: 15 },
  omittedSetAdjustmentsSpace: { height: 52 },
  // Web: rounded-xl px-5 text-sm font-bold min-h-11 with the primary gradient.
  finishButton: { alignItems: 'center', backgroundColor: colors.background + '99', borderWidth: 1, borderColor: colors.lineStrong, borderRadius: 12, justifyContent: 'center', minHeight: 44, paddingHorizontal: 12 },
  minimizeButton: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 5, marginLeft: 14, minHeight: 44, paddingHorizontal: 2 },
  minimizeText: { color: colors.text, flexShrink: 1, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  minimizeHint: { color: colors.secondary, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, fontVariant: ['tabular-nums'] },
  finishButtonText: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 15 },
  planTrigger: { justifyContent: 'center', minHeight: 44 },
  planTriggerText: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 17 },
  optionsTrigger: { alignItems: 'center', borderRadius: 8, height: 44, justifyContent: 'center', width: 44 },
  closureNotice: { backgroundColor: colors.surface, borderColor: colors.warning, borderRadius: 16, borderWidth: 1, gap: 4, marginHorizontal: 16, marginTop: 14, padding: 16 },
  closureAction: { alignItems: 'center', alignSelf: 'flex-start', borderRadius: 8, justifyContent: 'center', marginTop: 8, minHeight: 44, paddingHorizontal: 16 },
  closureActionText: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 14 },
  omittedWorkoutActionsSpace: { height: 49 },
  // .workout-primary-action: full width, 3rem tall, 0.9rem/700.
  primaryAction: { alignItems: 'center', borderRadius: 8, flexDirection: 'row', gap: 8, justifyContent: 'center', minHeight: 48 },
  primaryActionText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_700Bold', fontSize: 14.4, lineHeight: 20 },
  emptyWorkout: { borderBottomColor: colors.lineStrong, borderBottomWidth: 1, borderTopColor: colors.lineStrong, borderTopWidth: 1, paddingVertical: 22.4 },
  emptyWorkoutAction: { maxWidth: 320, width: '100%' },
  resumePanel: { backgroundColor: colors.surface, borderColor: colors.line, borderRadius: 8, borderWidth: 1, margin: 16, padding: 24 },
  resumeEyebrow: { color: colors.accent, fontFamily: 'InstrumentSans_700Bold', fontSize: 12, marginBottom: 8 },
  resumeTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 24, lineHeight: 26.4 },
  resumeCopy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 24, marginTop: 12 },
  resumeActions: { gap: 12, marginTop: 24 },
  quickStart: { marginTop: 21.6 },
  quickStartTitle: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 14.72, marginBottom: 11.2 },
  quickPickList: { borderTopColor: colors.line, borderTopWidth: 1 },
  quickPick: { alignItems: 'center', borderBottomColor: colors.line, borderBottomWidth: 1, flexDirection: 'row', gap: 16, justifyContent: 'space-between', minHeight: 57.6, paddingVertical: 12 },
  quickPickCopy: { flexShrink: 1, gap: 2.88 },
  quickPickName: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 14.4 },
  quickPickMeta: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 11.84 },
  quickPickAction: { color: colors.muted, fontFamily: 'InstrumentSans_700Bold', fontSize: 12.8 },
  pickerPressed: { backgroundColor: 'rgba(255, 255, 255, 0.035)' },

})
