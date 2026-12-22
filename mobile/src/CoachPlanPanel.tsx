import { useRef, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { equipmentOptions, levels } from '../../src/shared/coachPreview'
import type { WeightUnits } from '../../src/shared/weightUnits'
import { BottomSheet } from './BottomSheet'
import { plateRow } from './BottomNavigation'
import { KeyboardLift } from './KeyboardLift'
import { Icon } from './icons'
import { defaultPlanBrief, type PlanBrief } from './coachPlan'
import type { CoachController } from './coachController'
import { colors, fieldColors } from './theme'
import { Action, Art, c, Privacy, Usage } from './CoachUi'
import CoachPreview from './CoachPreview'

type Props = {
  uid: string; controller: CoachController; top: ReactNode; bottom: ReactNode; bottomInset: number
  visible: boolean; units: WeightUnits; openPrivacy: () => void; allowance: string | null
}
export default function CoachPlanPanel({ uid, controller, top, bottom, bottomInset, visible, units, openPrivacy, allowance }: Props) {
  const [brief, setBrief] = useState(defaultPlanBrief)
  const [sheet, show] = useState<'privacy' | 'level' | 'equipment' | null>(null)
  const [goalError, setGoalError] = useState(false)
  const goal = useRef<TextInput>(null)
  const { plan: result, planGeneration, planError } = controller.state
  const generating = planGeneration === 'generating'
  const available = controller.activeLimit ? allowance : controller.remaining == null ? null : controller.remaining + ' available today'
  function change<K extends keyof PlanBrief>(key: K, value: PlanBrief[K]) { setBrief(current => ({ ...current, [key]: value })) }
  function generate() {
    if (brief.goal.trim().length < 2) { setGoalError(true); goal.current?.focus(); return }
    void controller.generatePlan(brief)
  }
  if (result) return <CoachPreview {...{ uid, units, controller, result, visible, bottomInset }}/>
  return <View style={c.grow}>
    <KeyboardAwareScrollView bottomOffset={108} style={c.grow} contentContainerStyle={c.content} keyboardShouldPersistTaps="handled">
      <Art><Text accessibilityRole="header" style={c.title}>Workout brief</Text></Art>
      {top}
      <View style={[c.row, { marginTop: 10 }]}><Text style={c.label}>Goal</Text><Text style={c.note}>Required</Text></View>
      <TextInput {...fieldColors} ref={goal} accessibilityLabel="Plan goal" style={[s.box, s.goal]} placeholder="e.g. Build full-body strength" placeholderTextColor={colors.muted}
        value={brief.goal} onChangeText={v => { change('goal', v); setGoalError(false) }} maxLength={400} editable={!generating}/>
      {goalError && <Text accessibilityRole="alert" style={c.error}>Enter a plan goal.</Text>}
      <Text style={c.label}>Days per week</Text>
      <View style={[s.box, s.days]}>{[2,3,4,5,6].map(value => {
        const selected = brief.daysPerWeek === value
        return <Pressable key={value} accessibilityRole="button" accessibilityLabel={value + ' days'} accessibilityState={{ selected }} disabled={generating}
          onPress={() => change('daysPerWeek', value)} style={[c.action, c.grow, selected && s.selected]}>
          <Text style={[s.number, selected && s.active]}>{value}</Text>
        </Pressable>
      })}</View>
      <Pressable accessibilityRole="button" disabled={generating} style={[s.choice, c.line]} onPress={() => show('level')}>
        <Text style={c.label}>Experience</Text><Text style={s.value}>{levels.find(([v]) => v === brief.experience)?.[1]}</Text><Icon name="chevron-down"/>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={generating} style={s.choice} onPress={() => show('equipment')}>
        <Text style={c.label}>Equipment</Text><Text style={s.value}>{equipmentOptions.filter(([v]) => brief.equipment.includes(v)).map(([,label]) => label).join(', ') || 'None'}</Text><Icon name="chevron-down"/>
      </Pressable>
      <Text style={[c.note, { marginTop: 16 }]}>Optional</Text>
      <View style={s.box}>{(['focus','notes'] as const).map(key => {
        const focus = key === 'focus'
        return <View key={key} style={[c.row, focus && c.line]}>
          <Text style={[c.label, { width: 78, color: colors.secondary }]}>{focus ? 'Focus' : 'Notes'}</Text>
          <TextInput {...fieldColors} style={c.input} accessibilityLabel={focus ? 'Plan focus' : 'Additional notes'} placeholder={focus ? 'Muscles or exercises' : 'Time, preferences, limits'}
            placeholderTextColor={colors.muted} multiline={!focus} value={brief[key]} onChangeText={v => change(key, v)} maxLength={focus ? 160 : 400} editable={!generating}/>
        </View>
      })}</View>
      {bottom}
    </KeyboardAwareScrollView>
    <KeyboardLift rest={0} gap={-bottomInset} style={plateRow}><View style={[c.dock, s.rule]}>
      {!!planError && <Text accessibilityRole="alert" style={c.error}>{planError}</Text>}
      {planGeneration === 'interrupted' && <Text style={c.note}>Generation stopped.</Text>}
      <Usage plan own={controller.ownKey} available={available} open={() => show('privacy')}/>
      <View style={c.row}>{generating ? <Action primary onPress={() => controller.cancel()}>Stop generation</Action>
        : <Action primary disabled={!controller.canPlan} onPress={generate}>Generate plan</Action>}</View>
    </View></KeyboardLift>
    {sheet === 'privacy' && <Privacy plan close={() => show(null)} open={openPrivacy}/>}
    {(sheet === 'equipment' || sheet === 'level') && <BottomSheet title={sheet === 'level' ? 'Experience' : 'Equipment'} onClose={() => show(null)}>
      {close => <>{(sheet === 'level' ? levels : equipmentOptions).map(([v,label]) => {
        const selected = sheet === 'level' ? v === brief.experience : brief.equipment.includes(v)
        return <Pressable key={v} accessibilityRole="button" accessibilityState={{ selected }} style={s.choice} onPress={() => {
          if (sheet === 'level') close(() => change('experience', v))
          else change('equipment', selected ? brief.equipment.filter(item => item !== v) : [...brief.equipment, v])
        }}><Text style={c.body}>{label}</Text>{selected && <Icon name="check"/>}</Pressable>
      })}{sheet === 'equipment' && <Action primary onPress={() => close()}>Done</Action>}</>}
    </BottomSheet>}
  </View>
}
const s = StyleSheet.create({
  box: { marginTop: 8, paddingHorizontal: 14, borderRadius: 13, backgroundColor: colors.surface },
  goal: { ...c.input, flex: 0, fontSize: 18, minHeight: 50, marginBottom: 21 },
  days: { flexDirection: 'row', padding: 3, paddingHorizontal: 3, marginBottom: 10 },
  number: { ...c.label, fontSize: 19, color: colors.secondary },
  selected: { backgroundColor: colors.primaryEnd, borderRadius: 10 },
  active: { color: colors.onPrimary, fontFamily: 'InstrumentSans_700Bold' },
  choice: { ...c.row, minHeight: 55, paddingVertical: 8 },
  value: { ...c.label, color: colors.secondary, flex: 1, textAlign: 'right' },
  rule: { borderTopWidth: 1, borderColor: colors.line },
})
