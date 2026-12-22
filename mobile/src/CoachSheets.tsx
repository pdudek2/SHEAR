import { useState } from 'react'
import { FlatList, Pressable, Text, TextInput, View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { EXERCISE_CATEGORY_LABELS, getEquipmentLabel } from '../../src/lib/exerciseLabels'
import { equipmentOptions, move, toggleShelfPick, shelfRows, type Editor } from '../../src/shared/coachPreview'
import type { ExercisePick } from '../../src/shared/exercisePicks'
import { MAX_SESSION_EXERCISES } from '../../src/shared/workoutLimits'
import { BottomSheet } from './BottomSheet'
import { Action, c } from './CoachUi'
import { Icon } from './icons'
import { KeyboardLift } from './KeyboardLift'
import type { ExerciseMetadata } from './scopedRead'
import { colors, fieldColors } from './theme'

type Props = { editor: Editor; close: () => void }

function Order({ name, index, length, change }: { name: string; index: number; length: number; change: (to: number) => void }) {
  return <>
    <Action label={'Move up ' + name} disabled={!index} onPress={() => change(index - 1)}><Icon name="chevron-up"/></Action>
    <Action label={'Move down ' + name} disabled={index === length - 1} onPress={() => change(index + 1)}><Icon name="chevron-down"/></Action>
  </>
}

export function Names({ editor, close }: Props) {
  const [draft, set] = useState(editor.plan)
  const { days } = draft
  return <BottomSheet title="Plan and days" tall onClose={close}>{dismiss => <>
    <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" bottomOffset={84} style={c.grow}>
      <Text style={c.note}>Plan name</Text>
      <TextInput {...fieldColors} style={[c.input, c.line]} accessibilityLabel="Plan name" value={draft.name} maxLength={120} onChangeText={name => set({ ...draft, name })}/>
      {days.map((day,i) => <View style={[c.row, c.line]} key={i}>
        <TextInput {...fieldColors} style={c.input} accessibilityLabel={'Day ' + (i+1)} value={day.name} maxLength={80}
          onChangeText={name => set({ ...draft, days: days.map((item,j) => i === j ? { ...item, name } : item) })}/>
        <Order name={day.name} index={i} length={days.length} change={to => set({ ...draft, days: move(days,i,to) })}/>
        <Action label={'Remove ' + day.name} disabled={days.length === 1} onPress={() => set({ ...draft, days: days.filter((_,j) => j !== i) })}><Icon name="trash"/></Action>
      </View>)}
      {days.length < 14 && <Action onPress={() => set({ ...draft, days: [...days, { name: 'Day ' + (days.length+1), exercises: [] }] })}>+ Add day</Action>}
    </KeyboardAwareScrollView>
    <KeyboardLift rest={34}><View style={c.row}><Action primary disabled={draft.name.trim().length < 2 || days.some(d => !d.name.trim())} onPress={() => dismiss(() => editor.rename(draft))}>Done</Action></View></KeyboardLift>
  </>}</BottomSheet>
}

export function Shelf({ editor, close, custom, retry }: Props & { custom: ExerciseMetadata[]; retry?: () => void }) {
  const [query, search] = useState('')
  const [category, filter] = useState('')
  const [equipment, equip] = useState('')
  const [menu, show] = useState<'category'|'equipment'|null>(null)
  const [ordered, reorder] = useState(false)
  const [picks, select] = useState<ExercisePick[]>([])
  const list = shelfRows(custom, editor.rows, query, category, equipment)
  const full = picks.length + editor.rows.length >= MAX_SESSION_EXERCISES
  const categories = [['', 'All muscles'], ...Object.entries(EXERCISE_CATEGORY_LABELS)]
  const tools = [['', 'All equipment'], ...equipmentOptions]
  return <BottomSheet tall title={ordered ? 'Selected exercises' : 'Add to ' + editor.plan.days[editor.day]!.name}
    onBack={menu ? () => show(null) : ordered ? () => reorder(false) : undefined} onClose={close}>{dismiss => <>
    {ordered ? <FlatList data={picks} keyExtractor={p => p.source + p.exerciseId} renderItem={({ item, index }) =>
      <View style={[c.row, c.line, { minHeight: 56 }]}>
        <Text style={[c.bold, c.grow]}>{item.name}</Text>
        <Order name={item.name} index={index} length={picks.length} change={to => select(current => move(current,index,to))}/>
      </View>}/> : <>
      <View style={[c.row, c.line]}><Icon name="search" size={18}/><TextInput {...fieldColors} style={c.input} accessibilityLabel="Search exercises" placeholder="Search exercises"
        placeholderTextColor={colors.muted} value={query} onChangeText={search}/></View>
      <View style={[c.row,c.line]}>
        {(['category','equipment'] as const).map(key => <Action key={key} onPress={() => show(menu === key ? null : key)}>
          <Text style={c.note}>{key === 'category' ? EXERCISE_CATEGORY_LABELS[category] || 'All muscles' : equipment ? getEquipmentLabel(equipment) : 'All equipment'}</Text>
          <Icon name={menu === key ? 'chevron-up' : 'chevron-down'}/>
        </Action>)}
      </View>
      {retry && <Action onPress={retry}>Retry custom exercises</Action>}
      {menu ? <KeyboardAwareScrollView keyboardShouldPersistTaps="handled">{(menu === 'category' ? categories : tools).map(([v,label]) =>
        <Action key={v} onPress={() => { (menu === 'category' ? filter : equip)(v!); show(null) }}>{label}</Action>)}</KeyboardAwareScrollView> :
        <FlatList data={list} keyboardShouldPersistTaps="handled" keyExtractor={row => row.source + row.id}
          ListEmptyComponent={<Text style={c.note}>No matching exercises</Text>} renderItem={({ item }) => {
            const index = picks.findIndex(pick => item.id === pick.exerciseId && item.source === pick.source)
            const disabled = full && index < 0
            return <Pressable accessibilityRole="button" disabled={disabled} accessibilityState={{ selected: index >= 0, disabled }}
              style={[c.row, { minHeight: 65 }, disabled && c.dim]} onPress={() => select(toggleShelfPick(item, editor.rows.length))}>
              <View style={c.grow}><Text style={c.bold}>{item.name}</Text><Text style={c.note}>{EXERCISE_CATEGORY_LABELS[item.category]} · {getEquipmentLabel(item.equipment)}</Text></View>
              {index < 0 ? <Icon name="plus" size={18}/> : <Text style={c.bold}>{index+1}</Text>}
            </Pressable>
          }}/>}
    </>}
    <KeyboardLift rest={34}>{!!picks.length && <View style={[c.row, { paddingTop: 8, gap: 20 }]}>
      <Action onPress={() => reorder(!ordered)}>{ordered ? 'Back' : picks.length + ' selected'}</Action>
      <Action primary onPress={() => dismiss(() => editor.add(picks))}>{'Add ' + picks.length}</Action>
    </View>}</KeyboardLift>
  </>}</BottomSheet>
}
