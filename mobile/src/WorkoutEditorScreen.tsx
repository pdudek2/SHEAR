import { SelectOnFocusInput } from './SelectOnFocusInput'
import { formatSavedWorkoutDate } from '../../src/shared/workoutHistory'
import { WORKOUT_LABELS } from '../../src/shared/workoutDisplay'
import { workoutVolume } from '../../src/shared/progress'
import { formatCompactVolume } from '../../src/shared/weightUnits'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, BackHandler, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { HeaderScreen } from './HeaderScreen'
import { createSessionRevision, readExerciseMetadata, readUnits } from './firebase'
import { useAuthRuntime } from './runtime'
import { useSessionRead } from './useSessionRead'
import { forgetReads } from './scopedRead'
import { workoutEditorJournal } from './fileWorkoutEditorJournal'
import { WorkoutEditorController } from './workoutEditorController'
import { readWorkoutMutation, sendWorkoutMutation } from './workoutMutationNative'
import { editedWeightSlip, normalizeWorkoutDraft, workoutDraftDirty, type WorkoutDraft, type WorkoutDraftExercise, type WorkoutPendingOperation } from './workoutEditor'
import { acceptSetInput } from '../../src/shared/setInput'
import { formatWorkoutDate, formatWorkoutDuration, hasRecordedDuration } from './history'
import { workoutTitle } from '../../src/lib/workoutCopy'
import type { NavigationExit } from './BottomNavigation'
import HistoryHeader from './HistoryHeader'
import ActiveWorkoutReturnBar from './ActiveWorkoutReturnBar'
import ExercisePicker from './ExercisePicker'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { colors, fieldColors } from './theme'
import { ConfirmDialog } from './dialog'
import { Icon } from './icons'

const id = createSessionRevision
interface Dialog { title: string; copy: string; confirm: string; run: () => void; cancel?: () => void; keep?: () => void; back?: string }
function confirmDelete(draft: WorkoutDraft, controller: WorkoutEditorController, cancel?: () => void): Dialog {
  return {
    title: 'Delete workout?', confirm: 'Delete workout', cancel,
    copy: `${workoutTitle(draft.original)} · ${formatWorkoutDate(draft.startedAt)}\nThis removes the workout and updates your records.`,
    run: () => { void controller.submit('delete') },
  }
}
function pendingStatus(pending: WorkoutPendingOperation, storageFailed: boolean) {
  const deleting = pending.action === 'delete'
  if (pending.committed) return deleting ? 'Workout deleted. Stats cleanup is still pending.' : 'Workout saved. Stats are still syncing.'
  if (storageFailed) return 'The request could not be stored. Nothing was sent.'
  return deleting ? 'Deletion not confirmed. Check before trying again.' : 'Outcome not confirmed. Your change is saved on this device.'
}
export default function WorkoutEditorScreen({ workoutId, deleting }: { workoutId: string; deleting: boolean }) {
  const { user } = useAuthRuntime()
  return user ? <Editor key={`${user.uid}:${workoutId}`} uid={user.uid} workoutId={workoutId} deleting={deleting} /> : <View style={styles.screen}><Text style={styles.muted}>Restoring sign-in…</Text></View>
}
function Editor({ uid, workoutId, deleting }: { uid: string; workoutId: string; deleting: boolean }) {
  const router = useRouter(), insets = useSafeAreaInsets()
  const [controller] = useState(() => new WorkoutEditorController({ uid, workoutId, owner: id(), readUnits, newId: id, journal: workoutEditorJournal,
    read: op => readWorkoutMutation(uid, workoutId, op), send: op => sendWorkoutMutation(uid, op).finally(forgetReads) }))
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot)
  const draft = state.draft
  // Not state.busy: the first frame comes before the read starts.
  const loading = !draft && state.error === null
  const [labelPicker, setLabelPicker] = useState(false)
  const [picking, setPicking] = useState(false), [dialog, setDialog] = useState<Dialog | null>(null)
  const focus = useRef<object | null>(null), navigated = useRef(false), initialDelete = useRef(deleting)
  const loadCatalog = useCallback(() => readExerciseMetadata(uid), [uid])
  const catalog = useSessionRead(`workout-picker:${uid}`, loadCatalog)
  let content = draft?.original
  try { if (draft) content = normalizeWorkoutDraft(draft) } catch { /* keep the last saved summary while a field is incomplete */ }
  const sets = content?.exercises.flatMap(ex => ex.sets) ?? []
  useEffect(() => () => controller.dispose(), [controller])
  const back = useCallback((toList = false) => {
    // Drop the detail underneath the editor so Android Back cannot reopen a deleted workout.
    if (toList || controller.returnToHistory) { router.dismiss(); router.dismissTo('/history') }
    else router.dismissTo({ pathname: '/workout/[workoutId]', params: { workoutId } })
  }, [controller, router, workoutId])
  const finishNavigation = useCallback(() => {
    if (!['complete', 'gone', 'pending'].includes(controller.state.phase)) return false
    if (focus.current && !navigated.current) { navigated.current = true; back() }
    return true
  }, [back, controller])
  useEffect(() => { finishNavigation() }, [finishNavigation, state.phase])
  useEffect(() => {
    if (!initialDelete.current || !draft || state.busy || !focus.current || navigated.current) return
    initialDelete.current = false
    if (!draft.pending) setDialog(confirmDelete(draft, controller, () => {
      if (!workoutDraftDirty(draft)) void controller.discard()
      else back()
    }))
  }, [back, controller, draft, state.busy])
  const leave = useCallback<NavigationExit>(async proceed => {
    const here = focus.current
    if (!here || navigated.current) return
    const exit = await controller.prepareExit()
    if (exit === 'blocked' || focus.current !== here || navigated.current) return
    const go = async (discard: boolean) => {
      if (focus.current !== here || navigated.current) return
      navigated.current = true
      if (discard && !await controller.discard()) { navigated.current = false; return }
      if (focus.current === here) void proceed()
    }
    if (exit === 'confirm') {
      setDialog({ title: 'Leave this edit?', copy: 'Your changes have not been saved to the workout.', confirm: 'Discard changes',
        run: () => void go(true), keep: () => void go(false), cancel: () => controller.cancelExit() })
    } else await go(exit === 'discard')
  }, [controller])
  useFocusEffect(useCallback(() => {
    focus.current = {}; navigated.current = false
    if (!finishNavigation()) void controller.open()
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (Keyboard.isVisible()) { Keyboard.dismiss(); return true }
      leave(back); return true
    })
    return () => { focus.current = null; subscription.remove(); setDialog(null); controller.cancelExit() }
  }, [back, controller, finishNavigation, leave]))
  async function checkDeletion() {
    const here = focus.current
    const result = await controller.submit('check')
    if (!here || focus.current !== here || navigated.current || !draft) return
    if (result === 'confirm-delete') setDialog(confirmDelete(draft, controller))
    if (result === 'confirm-cleanup') setDialog({ title: 'Retry stats cleanup?', copy: 'The workout was deleted. Your records still need to update.',
      confirm: 'Retry cleanup', run: () => { void controller.submit('delete') } })
  }
  function change(edit: (draft: WorkoutDraft) => WorkoutDraft) { void controller.change(edit) }
  function changeExercise(rowId: string, edit: (ex: WorkoutDraftExercise) => WorkoutDraftExercise) {
    change(d => ({ ...d, exercises: d.exercises.map(ex => ex.rowId === rowId ? edit(ex) : ex) }))
  }
  const pending = draft?.pending
  const deletingWorkout = pending?.action === 'delete'
  const actionTitle = deletingWorkout
    ? state.busy ? 'Checking deletion…' : 'Check deletion'
    : state.busy ? 'Saving…' : pending ? 'Check and retry' : 'Save changes'
  const disabled = state.busy || state.leaving || !!dialog
  const locked = disabled || !!pending || state.phase !== 'editing'
  return <HeaderScreen>
    <HistoryHeader hideBrand onRequestAction={(_, go) => leave(go)}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.remove} onPress={() => leave(back)}><Icon name="chevron-left" size={20} /></Pressable>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>{deletingWorkout ? 'Workout deletion' : 'Edit workout'}</Text>
        <Text style={styles.date}>{draft ? formatSavedWorkoutDate(draft.startedAt) : ' '}</Text>
      </View>
    </HistoryHeader>
    <ActiveWorkoutReturnBar top onRequestExit={leave} />
    <View style={styles.screen}>
      {loading && <View style={[StyleSheet.absoluteFill, styles.loading]}><ActivityIndicator color={colors.accentText} /><Text style={styles.muted}>Loading workout…</Text></View>}
      <KeyboardAwareScrollView bottomOffset={16} stickyHeaderIndices={draft?.exercises.map((_, i) => 2 * i + 1)}
        keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {draft && <View style={styles.session}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Session type, ${draft.label || 'No label'}`} disabled={locked} onPress={() => setLabelPicker(true)} style={[styles.input, styles.labelInput]}><Text style={styles.labelValue}>{draft.label || 'No label'}</Text><Icon name="chevron-down" color={colors.textStrong} /></Pressable>
        </View>}
        {draft?.exercises.flatMap(ex => [
          <View key={`head-${ex.rowId}`} style={styles.header}>
            <View style={styles.row}>
              <Text accessibilityRole="header" style={styles.exerciseTitle}>{ex.name}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${ex.name}`} disabled={locked} style={styles.remove}
                onPress={() => change(d => ({ ...d, exercises: d.exercises.filter(item => item.rowId !== ex.rowId) }))}>
                <Icon name="trash" size={18} />
              </Pressable>
            </View>
            <View style={styles.row}>
              <Text style={[styles.muted, styles.index]}>Set</Text>
              <Text style={[styles.muted, styles.cell]}>{draft.units}</Text>
              <Text style={[styles.muted, styles.cell]}>Reps</Text>
              <View style={{ width: 44 }} />
            </View>
          </View>,
          <View key={ex.rowId} style={styles.sets}>
            {ex.sets.map((set, setIndex) => <View key={set.rowId} style={styles.row}>
              <Text style={[styles.index, styles.muted]}>{setIndex + 1}</Text>
              <SelectOnFocusInput accessibilityLabel={`Weight, ${ex.name}, set ${setIndex + 1}, ${draft.units}`} keyboardType="decimal-pad" maxLength={32} editable={!locked} value={set.weight} style={[styles.input, styles.cell]} {...fieldColors} onChangeText={weight => acceptSetInput(weight, set.weight, 'weight', draft.units) && changeExercise(ex.rowId, item => ({ ...item, sets: item.sets.map(s => s.rowId === set.rowId ? { ...s, weight } : s) }))} />
              <SelectOnFocusInput accessibilityLabel={`Reps, ${ex.name}, set ${setIndex + 1}`} keyboardType="number-pad" maxLength={16} editable={!locked} value={set.reps} style={[styles.input, styles.cell]} {...fieldColors} onChangeText={reps => acceptSetInput(reps, set.reps, 'reps', draft.units) && changeExercise(ex.rowId, item => ({ ...item, sets: item.sets.map(s => s.rowId === set.rowId ? { ...s, reps } : s) }))} />
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove set ${setIndex + 1}, ${ex.name}`} disabled={locked || ex.sets.length <= 1} onPress={() => changeExercise(ex.rowId, item => ({ ...item, sets: item.sets.filter(s => s.rowId !== set.rowId) }))} style={styles.remove}>{ex.sets.length > 1 && <Icon name="close" />}</Pressable>
            </View>)}
            <Action title="+ Set" disabled={locked || ex.sets.length >= 20} onPress={() => changeExercise(ex.rowId, item => ({ ...item, sets: [...item.sets, { rowId: id(), weight: '0', reps: '' }] }))} />
          </View>,
        ])}
        {draft && <View>
          <Action title="+ Add exercise" disabled={locked || draft.exercises.length >= 20} onPress={() => setPicking(true)} />
          <View style={styles.facts}>{[...(hasRecordedDuration(draft.startedAt, draft.finishedAt) ? [['Time', formatWorkoutDuration(draft.startedAt, draft.finishedAt)]] : []), ['Sets', String(sets.length)], ['Reps', String(sets.reduce((n, set) => n + set.reps, 0))], ['Volume', formatCompactVolume(workoutVolume(content?.exercises ?? []), draft.units)]].map(([label, value]) => <View key={label} style={styles.fact}><Text style={styles.label}>{label}</Text><Text numberOfLines={1} adjustsFontSizeToFit style={styles.factValue}>{value}</Text></View>)}</View>
        </View>}
      </KeyboardAwareScrollView>
      <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        {state.error && <Text accessibilityRole="alert" style={styles.error}>{state.error}</Text>}
        {pending && state.phase === 'unknown' && <Text style={styles.muted}>{pendingStatus(pending, state.storageFailed)}</Text>}
        <View>
          {state.storageFailed ? <>
            <Action title="Retry draft" disabled={disabled} onPress={() => void controller.retryStorage()} />
            {pending && (pending.committed
              ? <Action title="Back to history" disabled={disabled} onPress={() => leave(() => back(true))} />
              : <Action title="Cancel request" disabled={disabled} onPress={() => controller.cancelRequest()} />)}
          </>
            : state.phase === 'conflict' ? <Action title="Discard draft" disabled={disabled} onPress={() => setDialog({ title: 'Discard this draft?', copy: 'This removes your local draft from this device.', confirm: 'Discard draft', run: () => { void controller.discard() } })} />
              : draft ? <>
                <Action primary title={actionTitle} disabled={disabled} onPress={() => {
                  if (deletingWorkout) { void checkDeletion(); return }
                  const slip = pending ? null : editedWeightSlip(draft)
                  if (slip) setDialog({ title: slip.title, copy: slip.message, confirm: 'Save anyway', back: 'Fix', run: () => { void controller.submit('update') } })
                  else void controller.submit('update')
                }} />
                <Action title={pending ? 'Back to history' : 'Cancel'} disabled={disabled} onPress={() => leave(() => back(!!pending))} />
              </> : !loading && <Action title="Try again" disabled={disabled} onPress={() => void controller.open()} />}
        </View>
      </View>
    </View>
    {picking && <ExercisePicker userExercises={catalog.state} onRetryUserExercises={catalog.retry} onClose={() => setPicking(false)} onSelect={(exerciseId, name, exerciseSource) => {
      change(d => ({ ...d, exercises: [...d.exercises, { rowId: id(), exerciseId, name, exerciseSource, sets: [{ rowId: id(), weight: '0', reps: '' }] }] })); setPicking(false)
    }} />}
    {labelPicker && draft && <Modal transparent animationType="fade" onRequestClose={() => setLabelPicker(false)} statusBarTranslucent navigationBarTranslucent><View style={styles.backdrop}><View style={[styles.dialog, { maxHeight: '80%' }]}><Text style={[styles.exerciseTitle, { flex: 0 }]}>Session type</Text><ScrollView>{[...new Set(['', draft.label, ...WORKOUT_LABELS])].map(label => <Pressable key={label} accessibilityRole="button" accessibilityState={{ selected: draft.label === label }} onPress={() => { change(d => ({ ...d, label })); setLabelPicker(false) }} style={styles.action}><Text style={[styles.actionText, draft.label === label && { color: colors.accentText }]}>{label || 'No label'}</Text></Pressable>)}</ScrollView><Action title="Cancel" onPress={() => setLabelPicker(false)} /></View></View></Modal>}
    {dialog && <ConfirmDialog title={dialog.title} message={dialog.copy} onRequestClose={() => { const cancel = dialog.cancel; setDialog(null); cancel?.() }} buttons={[
      { text: dialog.back ?? (dialog.keep ? 'Keep editing' : 'Cancel'), style: 'cancel', onPress: () => { const cancel = dialog.cancel; setDialog(null); cancel?.() } },
      ...(dialog.keep ? [{ text: 'Leave with draft', onPress: () => { const go = dialog.keep!; setDialog(null); go() } }] : []),
      { text: dialog.confirm, style: 'destructive', onPress: () => { const go = dialog.run; setDialog(null); go() } },
    ]} />}
  </HeaderScreen>
}
function Action({ title, onPress, disabled, primary }: { title: string; onPress: () => void; disabled?: boolean; primary?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.action, primary && styles.primary, disabled && { opacity: .4 }]}>
    <Text style={[styles.actionText, primary && { color: colors.onPrimary }]}>{title}</Text>
  </Pressable>
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { paddingHorizontal: 20, paddingBottom: 16 },
  loading: { alignItems: 'center', justifyContent: 'center', gap: 12 },
  heading: { flexShrink: 1 },
  date: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 },
  title: { color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 24, letterSpacing: -.65 },
  session: { paddingTop: 4, paddingBottom: 8 },
  input: { minHeight: 44, color: colors.text, backgroundColor: colors.background, borderRadius: 8, fontFamily: 'InstrumentSans_500Medium', fontSize: 16, paddingHorizontal: 12, paddingVertical: 6, fontVariant: ['tabular-nums'] },
  labelInput: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  labelValue: { flex: 1, color: colors.textStrong, fontFamily: 'InstrumentSans_500Medium', fontSize: 16 },
  header: { backgroundColor: colors.surface, paddingBottom: 6 },
  exerciseTitle: { flex: 1, color: colors.textStrong, fontFamily: 'InstrumentSans_700Bold', fontSize: 16, letterSpacing: -.3 },
  muted: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sets: { gap: 6 },
  index: { width: 40 },
  cell: { flex: 1 },
  remove: { width: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', paddingTop: 16, gap: 8 },
  fact: { flex: 1, minWidth: 70 },
  factValue: { color: colors.textStrong, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 16 },
  label: { color: colors.muted, fontFamily: 'InstrumentSans_500Medium', fontSize: 13, marginBottom: 4 },
  action: { minHeight: 44, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center', borderRadius: 8 },
  primary: { backgroundColor: colors.accent, minHeight: 50, marginBottom: 4 },
  actionText: { color: colors.text, fontFamily: 'InstrumentSans_700Bold', fontSize: 16, letterSpacing: -.3 },
  dock: { paddingHorizontal: 20, paddingTop: 8, gap: 8 },
  error: { color: colors.warning, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  backdrop: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.7)' }, dialog: { backgroundColor: colors.surfaceRaised, borderRadius: 12, padding: 20, gap: 16 },
})
