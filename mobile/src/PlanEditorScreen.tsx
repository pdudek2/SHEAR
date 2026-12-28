import { SelectOnFocusInput } from './SelectOnFocusInput'
import { EmptyDay } from './EmptyDay'
import type { ExercisePick } from '../../src/shared/exercisePicks'
import { Action, c } from './CoachUi'
import { PlanLift } from './PlanLift'
import { BottomSheet } from './BottomSheet'
import { dayMinutes, move } from '../../src/shared/coachPreview'
import { dayCounts } from '../../src/shared/planOverview'
import compose from '../../src/assets/plans/compose.webp'
import { PastePlanSheet } from './PastePlanSheet'
import { PlanReview } from './PlanReview'
import { shouldSaveImportedDraft } from './coachPlan'
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Image, ScrollView, useWindowDimensions, BackHandler, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useFocusEffect, useRouter, type Href } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { HeaderScreen } from './HeaderScreen'
import { StatusBar } from 'expo-status-bar'

import ExercisePicker from './ExercisePicker'
import ExerciseForm from './ExerciseForm'
import { createSessionRevision, PlanRequestError, readExerciseMetadata, readTemplateFromServer, readUnits, savePlan } from './firebase'
import { useActiveRuntime, useAuthRuntime } from './runtime'
import { useSessionRead } from './useSessionRead'
import { renamePlanDay, resolveExercise, addPicksToDay, applyPlanAddition, newPlanDraft, normalizePlanDraft, PlanFieldError, refreshPlanDraftUnits, type EditorDay, type PlanAddition, type PlanDraft } from './planEditor'
import { applyPlanAdditionOnce, finishAcknowledgedPlanSave, releaseRejectedPlanSave, requestPlanEditorExit } from './planEditorFlow'
import { planEditorJournal } from './filePlanEditorJournal'
import { colors, fieldColors } from './theme'
import { showDialog } from './dialog'
import { planEditorExit } from './navigation'
import { Icon } from './icons'
import { pluralize } from '../../src/lib/pluralize'
import { newPlanDayId } from '../../src/shared/planDay'

const newId = () => createSessionRevision()

export default function PlanEditorScreen({ targetId, saveImport, returnTo, addition }: { targetId: string | null; saveImport?: string; returnTo?: 'dashboard'; addition?: PlanAddition }) {
  const { user } = useAuthRuntime()
  if (!user) return <SafeAreaView style={styles.screen}><Text style={styles.muted}>Restoring sign-in…</Text></SafeAreaView>
  return <Editor key={`${user.uid}:${targetId ?? 'new'}`} uid={user.uid} targetId={targetId} saveImport={saveImport} returnTo={returnTo} addition={addition} />
}

function Editor({ uid, targetId, saveImport, returnTo, addition }: { uid: string; targetId: string | null; saveImport?: string; returnTo?: 'dashboard'; addition?: PlanAddition }) {
  const active = useActiveRuntime()
  const router = useRouter()
  const { width } = useWindowDimensions()
  const [panel, panelTo] = useState<'new' | 'copy' | 'rename' | 'day' | 'move' | number | null>(null)
  const [dayName, setDayName] = useState('')
  const [expanded, expand] = useState<string>()
  const strip = useRef<ScrollView>(null)
  const [draft, setDraft] = useState<PlanDraft | null>(null)
  const ownerId = useRef(newId())
  const draftRef = useRef<PlanDraft | null>(null)
  const writeRef = useRef<Promise<void>>(Promise.resolve())
  const sequence = useRef(0)
  const alive = useRef(true)
  const focused = useRef(false)
  const exiting = useRef(false)
  const completed = useRef(false)
  const inputFocused = useRef(false)
  const [loadingError, setLoadingError] = useState<string | null>(null)
  const [storageError, setStorageError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [reloadAvailable, setReloadAvailable] = useState(false)
  const saveLock = useRef(false)
  const [busy, setBusy] = useState(false)
  const [durable, setDurable] = useState(true)
  const [editingImport, setEditingImport] = useState(false)
  const [showText, setShowText] = useState(false)
  const [picking, setPicking] = useState(false)
  // The pasted row being resolved in the selected day.
  const [resolving, setResolving] = useState<{ rowId: string; mode: 'choose' | 'create' } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const loadMetadata = useCallback(() => readExerciseMetadata(uid), [uid])
  const catalog = useSessionRead(uid, loadMetadata)

  useEffect(() => {
    alive.current = true
    let cancelled = false
    setDraft(null); draftRef.current = null; setLoadingError(null); setMessage(null); setReloadAvailable(false)
    void (async () => {
      try {
        const existing = await planEditorJournal.open(uid, targetId, ownerId.current)
        if (cancelled) return
        if (existing) { draftRef.current = existing; setDraft(existing); return }
        const [units, template] = await Promise.all([readUnits(uid), targetId ? readTemplateFromServer(uid, targetId) : Promise.resolve(null)])
        if (cancelled) return
        if (targetId && !template) { setLoadingError('Plan was deleted or is unavailable.'); return }
        const fresh = newPlanDraft(newId(), units, template, newId)
        if (!await planEditorJournal.saveIfOwned(uid, fresh, ownerId.current, null)) throw new Error('Plan editor changed while loading. Retry to open the latest draft.')
        if (cancelled) return
        draftRef.current = fresh; setDraft(fresh)
      } catch (error) { if (!cancelled) setLoadingError(error instanceof Error ? error.message : 'Could not open plan editor.') }
    })()
    return () => { cancelled = true; alive.current = false }
  }, [uid, targetId, attempt])

  function persist(next: PlanDraft): Promise<void> {
    const previous = draftRef.current
    const updated = { ...next, revision: (previous?.revision ?? next.revision) + 1 }
    draftRef.current = updated
    setDraft(updated)
    setStorageError(null); setDurable(false)
    const token = ++sequence.current
    const write = planEditorJournal.saveIfOwned(uid, updated, ownerId.current, previous && { draftId: previous.draftId, revision: previous.revision })
      .then((saved) => { if (!saved) throw new Error('This draft is open in another editor. Reload it before editing.') })
    writeRef.current = write
    void write.then(() => { if (alive.current && sequence.current === token) setDurable(true) },
      () => { if (alive.current && sequence.current === token) { setStorageError('Draft could not be saved on this device. Retry before leaving or saving.'); setDurable(false) } })
    return write
  }
  function change(edit: (current: PlanDraft) => PlanDraft, markDirty = true) {
    const current = draftRef.current
    if (!current || current.pending || busy) return
    const next = edit(current)
    if (next === current) return
    void persist({ ...next, dirty: current.dirty || markDirty })
    setMessage(null); setReloadAvailable(false)
  }
  function changeDay(edit: (day: EditorDay) => EditorDay) {
    change((current) => ({ ...current, days: current.days.map((day) => day.rowId === current.selectedDayId ? edit(day) : day) }))
  }
  // The dialog host is global, so a dialog of this editor is closed when the editor is left with it still open.
  const closeDialog = useRef<(() => void) | null>(null)
  const ask = (...dialog: Parameters<typeof showDialog>) => { closeDialog.current = showDialog(...dialog) }
  useFocusEffect(useCallback(() => () => closeDialog.current?.(), []))
  function leave(proceed: () => void | Promise<boolean>) {
    void requestPlanEditorExit({ flush: () => writeRef.current, draft: () => draftRef.current,
      storageFailed: () => !!storageError, isCurrent: () => alive.current && focused.current && !exiting.current,
      confirm: (title, copy, go) => ask(title, copy, [{ text: 'Stay', style: 'cancel' }, { text: 'Leave', onPress: go }]),
      proceed: () => { exiting.current = true; void Promise.resolve(proceed()).then((navigated) => { if (navigated === false) exiting.current = false }) },
    })
  }
  // The Back handler outlives renders; it calls the latest leave so a storage error raised since focus is seen.
  const exit = useCallback((action: 'saved' | 'leave' | 'back') => {
    exiting.current = true
    const step = planEditorExit(action, returnTo, router.canGoBack())
    if (step.kind === 'back') router.back()
    else router[step.kind](step.href as Href)
  }, [returnTo, router])
  const latestLeave = useRef(leave)
  latestLeave.current = leave
  useFocusEffect(useCallback(() => {
    focused.current = true
    exiting.current = false
    if (completed.current) { exit('saved'); return () => { focused.current = false } }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (picking) { setPicking(false); return true }
      if (resolving) { setResolving(null); return true }
      if (inputFocused.current) { Keyboard.dismiss(); inputFocused.current = false; return true }
      if (editingImport && draftRef.current?.pastedText) { setEditingImport(false); return true }
      latestLeave.current(() => exit('back')); return true
    })
    return () => { focused.current = false; subscription.remove() }
  }, [picking, resolving, editingImport, exit]))

  useFocusEffect(useCallback(() => {
    let cancelled = false
    const units = active.state.status === 'ready' || active.state.status === 'empty'
      ? Promise.resolve(active.state.units) : readUnits(uid)
    void units.then(async units => {
      if (cancelled || !alive.current || !focused.current) return
      await writeRef.current
      if (cancelled || !alive.current || !focused.current) return
      const current = draftRef.current
      if (current && current.units !== units) await persist(refreshPlanDraftUnits(current, units))
    }).catch(error => {
      if (!cancelled && alive.current) setMessage(error instanceof Error ? error.message : 'Could not refresh profile units. Reopen this editor to retry.')
    })
    return () => { cancelled = true }
  }, [uid, draft?.draftId, active.state.status, active.state.units]))

  const importAttempted = useRef(false)
  useEffect(() => {
    if (importAttempted.current || !focused.current || !shouldSaveImportedDraft(draft, saveImport)) return
    importAttempted.current = true
    router.setParams({ saveImport: undefined })
    void save()
  }, [draft?.draftId, saveImport])

  // Add to plan lands on the draft the journal opened, earlier edits included, as one revision; the row is scrolled to.
  const additionTried = useRef(false)
  const [addedRowId, setAddedRowId] = useState<string | null>(null)
  const scroll = useRef<KeyboardAwareScrollViewRef>(null)
  const dayEditorY = useRef(0)
  useEffect(() => {
    if (additionTried.current || !addition || !draft) return
    additionTried.current = true
    applyPlanAdditionOnce({ addition, draft: () => draftRef.current, busy: () => saveLock.current, refuse: setMessage,
      apply: () => {
        const outcome = applyPlanAddition(draftRef.current!, addition, newId)
        if (outcome.draft) change(() => outcome.draft!, !!outcome.rowId)
        setMessage(outcome.message)
        setAddedRowId(outcome.rowId)
      },
      clearParams: () => router.setParams({ addId: undefined, addSource: undefined, addName: undefined, addDay: undefined }),
    })
  }, [draft?.draftId, addition])

  async function save() {
    let current = draftRef.current
    if (!current || saveLock.current) return
    saveLock.current = true
    setBusy(true); setMessage(null)
    try {
      await writeRef.current
      if (storageError) throw new Error('Draft storage needs a successful retry.')
      if (!alive.current) return
      current = draftRef.current!
      if (!current.pending) {
        let request
        try {
          request = normalizePlanDraft(current, newId())
        } catch (error) {
          if (error instanceof PlanFieldError) {
            if (current.selectedDayId !== error.dayRowId) change(d => ({ ...d, selectedDayId: error.dayRowId }), false)
            if (current.pastedText) setEditingImport(true)
            expand(error.rowId)
            setAddedRowId(error.rowId)
          }
          setMessage(error instanceof Error ? error.message : 'Check the plan before saving.')
          return
        }
        await persist({ ...current, pending: request })
        current = draftRef.current!
      }
      const submitted = current.pending!
      const acknowledged = await savePlan(uid, submitted)
      if (!alive.current) return
      const outcome = await finishAcknowledgedPlanSave({ draft: () => draftRef.current!, acknowledged,
        read: (id) => readTemplateFromServer(uid, id), persist,
        clear: (latest) => planEditorJournal.clearIfOwned(uid, targetId, ownerId.current, latest.draftId, latest.revision),
        shouldNavigate: () => alive.current && focused.current && !exiting.current,
        navigate: () => exit('saved'),
      })
      if (!alive.current) return
      if (outcome === 'saved') {
        if (!focused.current || exiting.current) completed.current = true
      } else {
        setReloadAvailable(outcome !== 'newer')
        setMessage(outcome === 'changed' ? 'Plan changed after saving. Reload it to see the latest version.'
          : outcome === 'deleted' ? 'Plan was deleted after saving. Reload or discard this draft.'
            : 'A newer local draft exists. It was kept on this device.')
      }
    } catch (error) {
      if (!alive.current) return
      if (error instanceof PlanRequestError && draftRef.current) {
        try {
          const disposition = await releaseRejectedPlanSave(error.status, draftRef.current, persist)
          if (disposition === 'conflict') setReloadAvailable(true)
        } catch { /* storage error is displayed by persist */ }
      }
      setMessage(error instanceof PlanRequestError ? error.message : 'Could not confirm the save. Your draft is safe. Retry save to check again.')
    } finally { saveLock.current = false; if (alive.current) setBusy(false) }
  }
  async function discard() {
    const current = draftRef.current
    if (!current || current.pending || busy) return
    ask('Discard draft?', 'Your local changes will be removed.', [{ text: 'Keep draft', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: () => {
      void planEditorJournal.clearIfOwned(uid, targetId, ownerId.current, current.draftId, current.revision).then((cleared) => {
        if (alive.current && cleared) exit('leave')
        else if (alive.current) setMessage('Could not discard this draft. Retry.')
      }, () => { if (alive.current) setStorageError('Could not remove local draft. Retry.') })
    } }])
  }
  function reload() {
    ask('Reload plan?', 'This discards local changes and loads the latest server version.', [{ text: 'Keep draft', style: 'cancel' }, { text: 'Reload', style: 'destructive', onPress: () => {
      const current = draftRef.current
      if (!current || current.pending) return
      void (async () => {
        try {
          const latest = current.resolvedId ? await readTemplateFromServer(uid, current.resolvedId) : null
          const cleared = await planEditorJournal.clearIfOwned(uid, targetId, ownerId.current, current.draftId, current.revision)
          if (!alive.current) return
          if (!cleared) { setStorageError('Could not discard the local draft.'); return }
          if (current.resolvedId && latest) router.replace(`/templates/${current.resolvedId}/edit`)
          else if (current.resolvedId) router.dismissTo('/templates')
          else setAttempt((value) => value + 1)
        } catch { if (alive.current) setMessage('Could not load the latest plan. Retry Reload.') }
      })()
    } }])
  }
  if (!draft) return <SafeAreaView edges={['top']} style={styles.screen}><StatusBar style="light" /><View style={styles.loading}>{loadingError ? <><Text style={styles.error}>{loadingError}</Text><Pressable onPress={() => setAttempt((value) => value + 1)} style={styles.button}><Text style={styles.actionText}>Retry</Text></Pressable><Pressable onPress={() => router.dismissTo('/templates')} style={styles.button}><Text style={styles.muted}>Plans</Text></Pressable></> : <ActivityIndicator color={colors.accent} />}</View></SafeAreaView>
  const day = draft.days.find((item) => item.rowId === draft.selectedDayId) ?? draft.days[0]!
  const locked = busy || !!draft.pending
  const canAddDay = draft.days.length < 14
  const at = draft.days.indexOf(day)
  const moveIndex = typeof panel === 'number' ? panel : at
  const title = day.name.trim() || 'Day ' + (at + 1)
  const rows = day.exercises.map(r => ({ ...r, sets: Number(r.sets) || 0, targetReps: Number(r.targetReps) || 0, targetWeight: 0 }))
  const minutes = dayMinutes(rows,catalog.state.status === 'ready' ? catalog.state.data : [])
  function insert(copy: boolean) {
    const next: EditorDay = { rowId: newId(), dayId: newPlanDayId(), name: dayName.trim(),
      exercises: copy ? day.exercises.map(r => ({ ...r, rowId: newId() })) : [] }
    change(current => {
      if (current.days.length >= 14) return current
      const days = [...current.days]
      days.splice(copy ? at + 1 : days.length, 0, next)
      return { ...current, days, selectedDayId: next.rowId }
    })
  }
  const openRows = draft.days.reduce((sum, item) => sum + item.exercises.filter((exercise) => exercise.unmatched).length, 0)
  const resolvingRow = resolving ? day.exercises.find((exercise) => exercise.rowId === resolving.rowId) : undefined
  function resolveRow(rowId: string, exerciseId: string, name: string, source: 'global' | 'user'): boolean {
    if (day.exercises.some((exercise) => exercise.rowId !== rowId && exercise.exerciseId === exerciseId && exercise.exerciseSource === source)) { setMessage('Exercise is already in this day.'); return false }
    changeDay((item) => ({ ...item, exercises: item.exercises.map((row) => row.rowId !== rowId ? row
      : resolveExercise(row,exerciseId,name,source,!!draft?.pastedText)) }))
    setResolving(null)
    return true
  }
  const error = storageError ?? message
  const reloadReady = reloadAvailable || !!draft.resolvedId
  const canSubmit = (!!draft.pending || (draft.name.trim().length >= 2 && draft.days.some((item) => item.exercises.length > 0) && openRows === 0))
    && !(draft.resolvedId && !draft.pending) && !busy && !storageError
  const saveDisabled = !canSubmit || (!!targetId && !draft.dirty && !draft.pending)
  const addExercises = (picks:ExercisePick[]) => {
    const result = addPicksToDay(day,picks,newId)
    if (result.day) {
      changeDay(() => result.day!)
      setAddedRowId(result.day.exercises[day.exercises.length]!.rowId)
    }
    setMessage(result.message)
    setPicking(false)
  }
  const reviewing = !!draft.pastedText && !editingImport && !storageError && !reloadReady
  return <HeaderScreen>
    {reviewing ? <PlanReview draft={draft} day={day} onDay={item => change(current => ({ ...current, selectedDayId: item.rowId }), false)}
      onMatch={item => setResolving({ rowId: item.rowId, mode: 'choose' })} onEdit={() => setEditingImport(true)} onText={() => setShowText(true)}
      disabled={!canSubmit} busy={busy} error={error} onSave={() => void save()} /> : <>
    <View style={styles.screen}>
      <View style={[c.row,styles.header]}>
        <Action onPress={() => draft.pastedText ? setEditingImport(false) : leave(() => exit('leave'))}>
          <Icon name="chevron-left"/><Text style={c.body}>{draft.pastedText ? 'Review' : returnTo ? 'Train' : 'Plans'}</Text>
        </Action>
        <Pressable accessibilityRole="button" disabled={saveDisabled} onPress={() => void save()} style={[styles.save,saveDisabled && styles.quiet]}>
          <Text style={[c.label,saveDisabled ? styles.muted : c.onPrimary]}>{busy ? 'Saving…' : draft.pending ? 'Retry save' : 'Save plan'}</Text>
        </Pressable>
      </View>
      {(!!error || !!draft.pending || reloadReady || !durable || openRows > 0) && <View style={styles.notice}>
        {!!draft.pending && !busy && <Text style={c.note}>Save outcome unresolved</Text>}
        {!durable && <Text style={c.note}>Saving draft…</Text>}
        {!!openRows && <Text style={c.note}>Choose {openRows} to save</Text>}
        {!!error && <Text accessibilityRole="alert" style={c.error}>{error}</Text>}
        {reloadReady && !draft.pending && <Action onPress={reload}>Reload</Action>}
        {!!storageError && <Action onPress={() => void persist(draftRef.current!)}>Retry draft</Action>}
      </View>}
      <KeyboardAwareScrollView ref={scroll} bottomOffset={22} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={styles.art}>
          <Image accessible={false} fadeDuration={0} resizeMode="stretch" source={compose} style={{ position:'absolute', left:0, top:0, width, height:140 }}/>
          <TextInput accessibilityLabel="Plan name" {...fieldColors} placeholderTextColor={colors.muted} editable={!locked} maxLength={120} value={draft.name}
            placeholder="Name your plan" style={styles.title} onFocus={() => { inputFocused.current = true }} onBlur={() => { inputFocused.current = false }}
            onChangeText={value => change(current => ({ ...current, name: value }))}/>
          <Icon name="pencil" size={14}/>
        </View>
        {draft.skipped && draft.skipped.length > 0 && <View accessibilityLabel="Lines not added" style={styles.skipped}><Text style={styles.skippedTitle}>{draft.skipped.length} {pluralize(draft.skipped.length, 'line was', 'lines were')} not added</Text>{draft.skipped.map((item, index) => <View key={index} style={styles.skippedRow}><Text style={styles.skippedLine}>{item.line}</Text><Text style={styles.detail}>{item.reason}</Text></View>)}</View>}
        <View style={[c.row,c.line]}>
          <ScrollView horizontal ref={strip} showsHorizontalScrollIndicator={false} style={c.grow}
            onContentSizeChange={() => { if (at === draft.days.length-1) strip.current?.scrollToEnd() }}>
            {draft.days.map((item,i) => {
              const selected = day.rowId === item.rowId
              return <Pressable key={item.rowId} accessibilityRole="tab" accessibilityState={{ selected }} disabled={locked}
                style={[styles.tab,selected && styles.selected]} onPress={() => {
                  Keyboard.dismiss()
                  if (selected) panelTo('day')
                  else change(current => ({ ...current, selectedDayId:item.rowId }),false)
                }}>
                <Text style={[styles.tabName,!selected && styles.muted]}>{draft.days.length === 1 ? (day.exercises.length ? 'Day options' : 'Day 1') : item.name.trim() || 'Day ' + (i+1)}</Text>
                {selected && <Icon name="chevron-down" size={14}/>}
              </Pressable>
            })}
          </ScrollView>
          <Action disabled={locked || !canAddDay} onPress={() => { setDayName(''); panelTo('new') }}>
            {canAddDay && <Icon name="plus" size={17}/>}<Text style={c.label}>{canAddDay ? 'Add day' : '14 days max'}</Text>
          </Action>
        </View>
        {!day.exercises.length ? <EmptyDay key={day.rowId} uid={uid} locked={locked}
          custom={catalog.state.status === 'ready' ? catalog.state.data : []} ready={catalog.state.status === 'ready' && !catalog.state.fromCache}
          retry={catalog.state.status === 'error' ? catalog.retry : undefined} refresh={catalog.retry} add={pick => addExercises([pick])}/>
          : <View style={[c.row,styles.stats]}><Text style={c.note}>{dayCounts(rows.length,daySets(day))}</Text><Text style={c.label}>{minutes} min</Text></View>}
        <View onLayout={event => { dayEditorY.current = event.nativeEvent.layout.y }}>
          {day.exercises.map((r,i) => <View key={r.rowId} onLayout={r.rowId === addedRowId ? event => {
            const y = event.nativeEvent.layout.y
            setAddedRowId(null)
            requestAnimationFrame(() => scroll.current?.scrollTo({ y: Math.max(0, dayEditorY.current + y - 160) }))
          } : undefined}>
            <PlanLift uid={uid} row={r} units={draft.units} open={expanded === r.rowId || !!r.unmatched} locked={locked}
              focus={value => { inputFocused.current = value }} toggle={() => expand(expanded === r.rowId ? undefined : r.rowId)}
              update={patch => changeDay(d => ({ ...d, exercises: d.exercises.map(row => row.rowId === r.rowId ? { ...row, ...patch } : row) }))}
              move={day.exercises.length === 1 ? undefined : () => panelTo(i)}
              remove={() => changeDay(d => ({ ...d, exercises: d.exercises.filter(row => row.rowId !== r.rowId) }))}
              replace={() => setResolving({ rowId: r.rowId, mode: 'choose' })}
              create={() => setResolving({ rowId: r.rowId, mode: 'create' })}/>
          </View>)}
          <Pressable accessibilityRole="button" disabled={locked || day.exercises.length >= 20} onPress={() => setPicking(true)} style={styles.add}>
            <Icon name="plus"/><Text style={c.label}>Add exercises</Text>
          </Pressable>
        </View>
        {(draft.dirty || draft.resolvedId) && <Pressable accessibilityRole="button" disabled={locked} onPress={() => void discard()} style={styles.discard}><Text style={styles.muted}>Discard draft</Text></Pressable>}
      </KeyboardAwareScrollView>
    </View>
    </>}
    {panel === 'day' && <BottomSheet mutedTitle={draft.days.length > 1} title={draft.days.length > 1 ? 'Day ' + (at+1) + ' of ' + draft.days.length : 'Day options'} onClose={() => panelTo(null)}>{dismiss => <>
      {(draft.days.length > 1 || day.name.length > 80) && <Pressable accessibilityRole="button" accessibilityLabel="Rename day" style={styles.rename}
        onPress={() => dismiss(() => { setDayName(day.name); panelTo('rename') })}>
        <Text style={styles.dayTitle}>{title}</Text><Icon name="pencil" size={16}/>
      </Pressable>}
      {draft.days.length > 1 && <Pressable accessibilityRole="button" style={[styles.option,c.line]} onPress={() => dismiss(() => panelTo('move'))}>
        <Icon name="arrow-up-down"/><Text style={[styles.dayAction,c.grow]}>Move</Text><Icon name="chevron-right" size={16}/>
      </Pressable>}
      <Pressable accessibilityRole="button" style={[styles.option,!canAddDay && {opacity:.45}]} disabled={!canAddDay}
        onPress={() => dismiss(() => { setDayName(title.slice(0,75) + ' copy'); panelTo('copy') })}>
        <Icon name="copy"/><Text style={[styles.dayAction,c.grow]}>Duplicate</Text><Icon name="chevron-right" size={16}/>
      </Pressable>
      {draft.days.length > 1 && <Pressable accessibilityRole="button" style={[styles.option,styles.last]} onPress={() => dismiss(() => ask('Remove day?', title, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => change(current => {
          const days = current.days.filter(d => d.rowId !== day.rowId)
          return { ...current, days, selectedDayId: days[Math.min(at,days.length-1)]!.rowId }
        }) },
      ]))}><Icon name="trash"/><Text style={styles.dayAction}>Remove day</Text></Pressable>}
    </>}</BottomSheet>}
    {(panel === 'new' || panel === 'copy' || panel === 'rename') && <BottomSheet
      mutedTitle title={panel === 'rename' ? 'Rename day' : panel === 'new' ? 'New day' : 'Duplicate ' + title} onClose={() => panelTo(null)}>{dismiss =>
      <View style={c.row}><SelectOnFocusInput autoFocus selectAll={panel !== 'new'} accessibilityLabel="Day name" {...fieldColors} placeholderTextColor={colors.muted} style={[c.input,styles.dayTitle,styles.dayField]} value={dayName}
        maxLength={80} onChangeText={setDayName} placeholder={'Day ' + (panel === 'rename' ? at+1 : draft.days.length+1)}/>
        <Pressable style={styles.save} accessibilityRole="button" onPress={() => dismiss(() => {
          if (panel === 'rename') change(current => renamePlanDay(current, dayName))
          else insert(panel === 'copy')
        })}><Text style={[c.label,{color:colors.background}]}>{panel === 'rename' ? 'Done' : panel === 'new' ? 'Add day' : 'Duplicate'}</Text></Pressable>
      </View>}</BottomSheet>}
    {(panel === 'move' || typeof panel === 'number') && <BottomSheet title={panel === 'move' ? 'Move day' : 'Move exercise'} onClose={() => panelTo(null)}>{dismiss =>
      <>
        <Text style={styles.dayTitle}>{panel === 'move' ? title : day.exercises[panel]?.name}</Text>
        {(panel === 'move' ? draft.days : day.exercises).map((item,i) => <View key={item.rowId}>
          {i === 0 && moveIndex > 0 && <Text style={styles.position}>Place before</Text>}
          {i === moveIndex + 1 && <Text style={styles.position}>Place after</Text>}
          <Pressable accessibilityRole="button" style={[styles.option,i === moveIndex ? styles.current : c.line,moveIndex === 0 && i === 0 && { marginTop:12 }]}
            disabled={i === moveIndex} onPress={() => dismiss(() => {
              if (panel === 'move') change(current => ({ ...current, days: move(current.days,at,i) }))
              else changeDay(current => ({ ...current, exercises: move(current.exercises,panel,i) }))
            })}>
            <Text style={c.note}>{i+1}</Text><Text style={[c.label,c.grow]}>{i === moveIndex ? 'Current position' : item.name || 'Day ' + (i+1)}</Text>
            {i === moveIndex && <Icon name="check"/>}
          </Pressable>
        </View>)}
      </>}</BottomSheet>}
    {showText && reviewing && <PastePlanSheet uid={uid} original={draft.pastedText} onClose={() => setShowText(false)}
      onReview={updated => change(current => ({ ...updated, draftId: current.draftId }))} />}
    {resolving?.mode === 'choose' && resolvingRow && <ExercisePicker userExercises={catalog.state} onRetryUserExercises={catalog.retry} title={resolvingRow.unmatched ? "Which exercise?" : "Replace exercise"} createFor={resolvingRow.unmatched ? undefined : uid}
      matching={resolvingRow.unmatched ? {
        line: resolvingRow.unmatched.line,
        create: resolvingRow.unmatched.reason === 'duplicate' ? undefined : () => setResolving({ rowId: resolvingRow.rowId, mode: 'create' }),
        remove: () => changeDay(item => ({ ...item, exercises: item.exercises.filter(row => row.rowId !== resolvingRow.rowId) })),
      } : undefined} suggestions={resolvingRow.unmatched?.suggestions} onClose={() => setResolving(null)} onSelect={(exerciseId, name, source) => { resolveRow(resolvingRow.rowId, exerciseId, name, source) }} />}
    {resolving?.mode === 'create' && resolvingRow && <ExerciseForm uid={uid} exercise={null} initialName={resolvingRow.name} onClose={() => setResolving(null)} onSaved={(created) => { catalog.retry(); if (created) resolveRow(resolvingRow.rowId, created.id, created.name, 'user'); else setResolving(null) }} />}
    {picking && <ExercisePicker userExercises={catalog.state} onRetryUserExercises={catalog.retry} onClose={() => setPicking(false)} createFor={uid} onSelect={() => undefined} onSelectMany={addExercises} />}
  </HeaderScreen>
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  loading: { flex: 1, justifyContent: 'center', alignItems:'center' },
  button: c.action, actionText: c.label, error: c.error, detail: c.note,
  header: { minHeight: 62, paddingHorizontal: 20 },
  save: { paddingHorizontal: 16, minHeight: 40, borderRadius: 11, backgroundColor: colors.primaryEnd, justifyContent: 'center' },
  quiet: { backgroundColor: colors.surfaceRaised },
  notice: { paddingHorizontal: 20 },
  content: { paddingHorizontal: 20, paddingBottom: 60 },
  art: { marginHorizontal:-20, paddingHorizontal:20, minHeight:140, flexDirection:'row', alignItems:'center', gap:6 },
  title: { ...c.title, fontSize:32, lineHeight:40, flexShrink:1, padding:0 },
  tab: { flexDirection:'row', alignItems:'center', gap:5, minHeight:54, marginRight:18 },
  tabName: { ...c.label, fontSize:19, letterSpacing:-.6, fontFamily:'InstrumentSans_600SemiBold' },
  selected: { borderBottomWidth:2, borderColor:colors.text },
  muted: { color:colors.muted },
  position: { ...c.note, marginTop:20, marginBottom:6 },
  current: { backgroundColor:colors.surfaceHigh, borderRadius:12, paddingHorizontal:10 },
  option: { flexDirection:'row', alignItems:'center', gap:14, minHeight:58 },
  last: { borderTopWidth:1, borderColor:colors.line },
  rename: { flexDirection:'row', alignItems:'center', gap:8, minHeight:44, marginBottom:12 },
  dayAction: { color:colors.text, fontSize:17, fontFamily:'InstrumentSans_600SemiBold' },
  dayTitle: { color:colors.text, fontSize:25, fontFamily:'InstrumentSans_600SemiBold', flexShrink:1, letterSpacing:-.8 },
  dayField: { borderBottomWidth:1, borderBottomColor:colors.text },
  stats: { minHeight:50 },
  add: { flexDirection:'row', alignItems:'center', gap:8, minHeight:55 },
  discard: { minHeight:48, justifyContent:'center', alignItems:'center', marginTop:22 },
  skipped: { paddingTop: 16, paddingBottom: 12, gap: 6, borderBottomWidth: 1, borderBottomColor: 'rgba(244,238,232,0.08)' }, skippedTitle: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 13.5 }, skippedRow: { gap: 1 }, skippedLine: { color: colors.text, fontFamily: 'InstrumentSans_400Regular', fontSize: 13 },
})

function daySets(day: { exercises: { sets: string }[] }): number {
  return day.exercises.reduce((sum, exercise) => sum + (Number(exercise.sets) || 0), 0)
}
