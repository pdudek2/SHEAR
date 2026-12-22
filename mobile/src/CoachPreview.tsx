import { useCallback, useRef, useState } from 'react'
import { BackHandler, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { adjustLift, coachPlanError, dayMinutes, fieldLabel, fields, fieldValue, planEditor, preview, type Editor, type Field } from '../../src/shared/coachPreview'
import type { WeightUnits } from '../../src/shared/weightUnits'
import { MAX_SESSION_EXERCISES } from '../../src/shared/workoutLimits'
import { KeyboardLift } from './KeyboardLift'
import { BottomSheet } from './BottomSheet'
import { plateRow } from './BottomNavigation'
import { Action, Art, c } from './CoachUi'
import { Names, Shelf } from './CoachSheets'
import { generatedPlanDraft, type PlanResult } from './coachPlan'
import { coachSave } from './coachSave'
import type { CoachController } from './coachController'
import { createSessionRevision, PlanRequestError, readExerciseMetadata, readTemplateFromServer, savePlan } from './firebase'
import { planEditorJournal } from './filePlanEditorJournal'
import { useSessionRead } from './useSessionRead'
import { colors, fieldColors } from './theme'
import { Icon } from './icons'

function Stepper({ field, editor, index, units }: { field: Field; editor: Editor; index: number; units: WeightUnits }) {
  const row = editor.rows[index]!
  const [typing, set] = useState<string | null>(null)
  const label = fieldLabel(field, units)
  const value = fieldValue(row, field, units)
  function change(text: string, step = 0) {
    const next = adjustLift(row, field, text, units, step)
    if (next) editor.replace(index, next)
    set(step ? null : text)
  }
  return <View style={[s.field, field !== 'sets' && s.divide]}>
    <Text style={c.note}>{label}</Text>
    <TextInput {...fieldColors} style={s.number} value={typing ?? value} placeholder="Auto" placeholderTextColor={colors.muted} maxLength={9}
      accessibilityLabel={label} selectTextOnFocus keyboardType={field === 'targetWeight' ? 'decimal-pad' : 'number-pad'}
      onChangeText={text => change(text)} onBlur={() => set(null)}/>
    <View style={c.row}>{[-1,1].map(step => <Action key={step} label={(step > 0 ? 'Increase ' : 'Decrease ') + label}
      onPress={() => change(value,step)}><Icon name={step > 0 ? 'plus' : 'minus'} size={18} color={colors.text}/></Action>)}</View>
  </View>
}

type Props = { uid: string; units: WeightUnits; controller: CoachController; result: PlanResult; visible: boolean; bottomInset: number }
export default function CoachPreview({ uid, units, controller, result, visible, bottomInset }: Props) {
  const router = useRouter()
  const { width } = useWindowDimensions()
  const [state, update] = useState(() => preview(result.plan))
  const editor = planEditor(state, update)
  const { plan, day, editing, rows, expanded } = editor
  const [original, remember] = useState(result.plan)
  const [sheet, show] = useState<'brief'|'info'|'names'|'shelf'|number|null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, fail] = useState('')
  const [recover, setRecover] = useState(false)
  const [session] = useState(() => coachSave(uid, planEditorJournal, createSessionRevision()))
  const lock = useRef(false)
  const foreground = useRef(false)
  const load = useCallback(() => readExerciseMetadata(uid), [uid])
  const catalog = useSessionRead(uid, load, visible)
  const custom = catalog.state.status === 'ready' ? catalog.state.data : []
  const locked = busy || session.installed
  const dismiss = () => show(null)
  const cancel = useCallback(() => { Keyboard.dismiss(); update(preview(original)) }, [original])
  useFocusEffect(useCallback(() => {
    if (!visible) return
    foreground.current = true
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (locked) return busy
      if (editing) cancel()
      else show('brief')
      return true
    })
    return () => { foreground.current = false; sub.remove() }
  }, [busy, cancel, editing, locked, visible]))
  function edit(index: number | null) {
    remember(plan)
    fail('')
    editor.set({ editing: true, expanded: index })
  }
  function accept() {
    Keyboard.dismiss()
    const issue = coachPlanError(plan)
    if (issue) { editor.set({ issue }); return }
    editor.set({ editing: false, expanded: null })
  }
  async function save() {
    if (lock.current || editing) return
    lock.current = true
    setBusy(true)
    fail('')
    const active = controller.captureCurrent()
    try {
      const outcome = await session.submit({
        create: () => generatedPlanDraft(plan, units, createSessionRevision, true),
        current: () => active() && foreground.current,
        save: savePlan, read: readTemplateFromServer,
        navigate: () => router.replace('/dashboard'),
      })
      if (outcome === 'saved') controller.clearPlan()
      else if (outcome === 'paused') fail('Could not confirm the save.')
      else {
        setRecover(true)
        fail(outcome === 'occupied' ? 'A plan draft is already on this device.' :
          outcome === 'newer' ? 'A newer draft was kept on this device.' : 'The saved plan has changed. Check the draft.')
      }
    } catch (error) {
      if (error instanceof PlanRequestError) {
        try {
          const outcome = await session.reject(error.status)
          if (outcome !== 'unknown') setRecover(true)
          fail(outcome === 'unknown' ? 'Could not confirm the save.' : error.message)
        } catch { setRecover(true); fail('Check the draft on this device.') }
      } else fail('Could not confirm the save.')
    } finally { lock.current = false; setBusy(false) }
  }
  return <View style={c.grow}>
    <KeyboardAwareScrollView style={c.grow} contentContainerStyle={c.content} keyboardShouldPersistTaps="handled" bottomOffset={98}>
      <Art day={day} editing={editing}>
        <Pressable accessibilityRole="button" disabled={locked} style={[s.link, locked && c.dim]} onPress={() => show(editing ? 'names' : 'brief')}>
          <Icon name={editing ? 'pencil' : 'chevron-left'} size={15}/><Text style={c.note}>{editing ? 'Plan and days' : 'Brief'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={[s.link, { paddingRight: 30, paddingBottom: 8 }]} onPress={() => show('info')}>
          <Text style={[c.title, { flexShrink: 1, textShadowColor: colors.background, textShadowRadius: 6 }]}>{plan.name}</Text><Icon name="info"/>
        </Pressable>
      </Art>
      {result.context.status === 'limited' && <Text style={c.note}>Plan was created with some data unavailable: {result.context.unavailableSources.join(', ')}.</Text>}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={c.line} contentContainerStyle={s.days}>
        {plan.days.map((d,i) => <Pressable key={i} accessibilityRole="button" accessibilityState={{ selected: i === day }}
          onPress={() => editor.select(i)} style={[s.day, { minWidth: (width-40)/Math.min(plan.days.length,3), maxWidth: plan.days.length === 1 ? width-40 : (width-40)*.72 }, i === day && s.active]}>
          <Text style={[s.name, i === day && s.selected]}>{d.name}</Text><Text style={c.note}>{dayMinutes(d.exercises,custom)} min</Text>
        </Pressable>)}
      </ScrollView>
      <Text style={[c.note, { marginTop: 18, marginBottom: 6 }]}>{rows.length} {rows.length === 1 ? 'exercise' : 'exercises'} · {rows.reduce((n,r) => n+r.sets,0)} sets</Text>
      {rows.map((row,i) => {
        const open = expanded === i
        const weight = fieldValue(row, 'targetWeight', units)
        return <View key={row.exerciseSource + row.exerciseId} style={i < rows.length - 1 && c.line}>
          <View style={c.row}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => editor.toggle(i)}
              style={[c.row, c.grow, { minHeight: editing ? 56 : 69, paddingVertical: 8 }]}>
              <Text style={[c.bold, c.grow]}>{row.name}</Text>
              {(!open || !editing) && <>
                <Text style={[c.bold, s.reps]}>{row.sets} <Text style={c.note}>×</Text> {row.targetReps}</Text>
                <Text style={[c.label, s.weight]}>{weight ? <>{weight}<Text style={c.note}> {units}</Text></> : 'Auto'}</Text>
              </>}
              {open ? <Icon name="chevron-up"/> : !editing && <Icon name="chevron-right"/>}
            </Pressable>
            {editing && !open && <Action label={'Move ' + row.name} onPress={() => show(i)}><Icon name="grip" size={20}/></Action>}
          </View>
          {open && (editing ? <>
            <View style={{ flexDirection: 'row' }}>{fields.map(field => <Stepper key={field} {...{ editor, units, field, index: i }}/> )}</View>
            <View style={[c.row, { marginBottom: 8 }]}>
              <Action label={'Remove ' + row.name} onPress={() => editor.remove(i)}><Icon name="trash" size={18}/></Action>
              <Action onPress={() => { Keyboard.dismiss(); editor.replace(i, { ...row, targetWeight: 0 }) }}>Auto weight</Action>
            </View>
          </> : <Action disabled={locked} onPress={() => edit(i)}>Edit exercise</Action>)}
        </View>
      })}
      {editing && rows.length < MAX_SESSION_EXERCISES && <Action onPress={() => show('shelf')}>+ Add exercise</Action>}
    </KeyboardAwareScrollView>
    <KeyboardLift rest={0} gap={-bottomInset} style={plateRow}><View style={[c.dock, { paddingTop: 8 }]}>
      {!!(failure || state.issue) && <Text accessibilityRole="alert" style={c.error}>{failure || state.issue}</Text>}
      <View style={[c.row, { gap: 18 }]}>
        {editing ? <><View style={s.side}><Action onPress={cancel}>Cancel</Action></View><Action primary onPress={accept}>Done</Action></>
          : recover ? <><Action onPress={() => { if (session.installed) controller.clearPlan(); else { setRecover(false); fail('') } }}>Close</Action>
            <Action primary onPress={() => router.push('/templates/new')}>Open existing draft</Action></>
          : <><View style={s.side}><Action disabled={locked} onPress={() => edit(null)}><Icon name="pencil"/><Text style={c.body}>Edit plan</Text></Action></View>
            <Action primary disabled={busy} onPress={() => void save()}>{busy ? 'Saving…' : failure ? 'Try again' : 'Save plan'}</Action></>}
      </View>
    </View></KeyboardLift>
    {sheet === 'info' && <BottomSheet title={plan.name} onClose={dismiss}>{() => <Text style={c.body}>{plan.summary}</Text>}</BottomSheet>}
    {sheet === 'brief' && <BottomSheet title="Return to brief?" onClose={dismiss}>{close => <>
      <Action onPress={() => close(() => controller.clearPlan())}>Discard plan</Action>
      <Action onPress={() => close()}>Keep plan</Action>
    </>}</BottomSheet>}
    {sheet === 'names' && <Names editor={editor} close={dismiss}/>}
    {sheet === 'shelf' && <Shelf editor={editor} close={dismiss} custom={custom} retry={catalog.state.status === 'error' ? catalog.retry : undefined}/>}
    {typeof sheet === 'number' && <BottomSheet title={'Move ' + rows[sheet]?.name} onClose={dismiss}>{close => rows.map((r,i) =>
      <Action key={i} onPress={() => close(() => editor.move(sheet,i))}>{(i+1) + '. ' + r.name + (i === sheet ? ' · Current' : '')}</Action>)}</BottomSheet>}
  </View>
}
const s = StyleSheet.create({
  link: { ...c.row, minHeight: 44, alignSelf: 'flex-start' }, side: { width: '29%' },
  days: { flexGrow: 1 }, day: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5, paddingVertical: 14, gap: 3, minHeight: 90, borderBottomWidth: 2, borderColor: 'transparent' },
  active: { borderColor: colors.text }, name: { ...c.label, fontSize: 21, letterSpacing: -.55, color: colors.secondary, textAlign: 'center' },
  selected: { fontFamily: 'InstrumentSans_700Bold', color: colors.textStrong },
  reps: { minWidth: 56, textAlign: 'center' }, weight: { minWidth: 60, textAlign: 'right', color: colors.secondary },
  field: { flex: 1, alignItems: 'center' }, divide: { borderLeftWidth: 1, borderColor: colors.line },
  number: { ...c.title, width: '100%', minHeight: 44, fontSize: 28, padding: 0, textAlign: 'center' },
})
