import { useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { dayOptions, gearFilters, muscleFilters, type PickerItem } from '../../src/shared/library'
import type { ExercisePick } from '../../src/shared/exercisePicks'
import { ResultPicker } from './ResultPicker'
import { Action, c } from './CoachUi'
import { colors, fieldColors } from './theme'
import { Icon } from './icons'
import ExerciseForm from './ExerciseForm'

export function EmptyDay({ uid, custom, locked, ready, retry, refresh, add }: {
  uid:string; custom:PickerItem[]; locked:boolean; ready:boolean; retry?:()=>void
  refresh:()=>void; add:(pick:ExercisePick)=>void
}) {
  const [query, search] = useState('')
  const [category, muscle] = useState('all')
  const [equipment, gear] = useState('all')
  const [creating, form] = useState(false)
  const [count, show] = useState(12)
  const rows = dayOptions(custom,category,equipment,query)
  return <>
    <View style={[c.row,c.line]}>
      <Icon name="search" size={19}/>
      <TextInput accessibilityLabel="Search exercises" placeholder="Search exercises" {...fieldColors} placeholderTextColor={colors.muted}
        style={[c.input,c.grow,{minHeight:60}]} value={query} onChangeText={search}/>
    </View>
    <View style={[c.row,c.line]}>
      <ResultPicker title="Muscle group" value={category} options={muscleFilters} onChange={muscle}/>
      <ResultPicker title="Equipment" value={equipment} options={gearFilters} onChange={gear}/>
    </View>
    {retry && <Action onPress={retry}>Retry custom exercises</Action>}
    {rows.slice(0,count).map(row => <Pressable key={row.source + row.exerciseId} accessibilityRole="button"
      accessibilityLabel={'Add ' + row.name} disabled={locked} style={[c.row,s.pick]} onPress={() => add(row)}>
      <View style={c.grow}><Text style={s.label}>{row.name}</Text>
        <Text style={c.note}>{row.meta}{row.source === 'user' && ' · Custom'}</Text></View>
      <Icon name="plus"/>
    </Pressable>)}
    {rows.length > count && <Action onPress={() => show(count + 20)}>Show more</Action>}
    {!rows.length && ready && (query.trim().length >= 2
      ? <Action disabled={locked} onPress={() => form(true)}>{'Create “' + query.trim() + '”'}</Action>
      : <Text style={c.note}>No results</Text>)}
    {creating && <ExerciseForm uid={uid} exercise={null} initialName={query.trim()} onClose={() => form(false)}
      onSaved={created => {
        form(false)
        refresh()
        if (created) add({ exerciseId:created.id, name:created.name, source:'user' })
      }}/>}
  </>
}

const s = StyleSheet.create({
  label: { ...c.label, fontSize:17, letterSpacing:-.4, marginBottom:3 },
  pick: { minHeight:68 },
})
