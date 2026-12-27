import { SelectOnFocusInput } from './SelectOnFocusInput'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { CHECK_HINT, unmatchedHint } from '../../src/shared/planImport'
import { planWeight } from '../../src/shared/planOverview'
import { weightStep, type WeightUnits } from '../../src/shared/weightUnits'
import { readTemplateBestSet } from './firebase'
import { Action, c } from './CoachUi'
import { Icon } from './icons'
import { colors, fieldColors } from './theme'
import type { EditorExercise } from './planEditor'

function Source({ uid, row, units }: { uid: string; row: EditorExercise; units: WeightUnits }) {
  const { exerciseId, exerciseSource } = row
  const [last, set] = useState<number | null>()
  useEffect(() => {
    let current = true
    void readTemplateBestSet(uid, exerciseId, exerciseSource).then(result => {
      if (current) set(result?.bestSetWeight ?? 0)
    }).catch(() => { if (current) set(null) })
    return () => { current = false }
  }, [uid,exerciseId,exerciseSource])
  return <Text style={c.note}>{last == null ? last === null ? 'History unavailable' : '…'
    : last > 0 ? planWeight(last,units) + ' from last session'
      : Number(row.weight) > 0 ? row.weight + ' ' + units + ' from plan' : 'Auto weight'}</Text>
}

export function PlanLift({ uid, row, units, open, locked, toggle, update, move, remove, replace, create, focus }: {
  uid: string; row: EditorExercise; units: WeightUnits; open: boolean; locked: boolean; toggle: () => void
  update: (patch: Partial<EditorExercise>) => void; move?: () => void; remove: () => void; replace: () => void; create: () => void
  focus: (value: boolean) => void
}) {
  return <View style={[c.line,open && s.open]}>
    <View style={c.row}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={toggle} style={[c.grow,c.row,s.head]}>
        <Text style={[c.grow,s.heading]}>{row.name}</Text>
        {row.exerciseSource === 'user' && <Text style={c.note}>mine</Text>}
        {open ? <Icon name="chevron-up" size={14}/> : <>
          <Text style={c.label}>{row.sets || '—'} × {row.targetReps || '—'}</Text>
          <Text style={[s.weight,c.label]}>{Number(row.weight.replace(',','.')) === 0 ? 'Auto' : row.weight + ' ' + units}</Text>
        </>}
      </Pressable>
      {open && <Action label={'Remove ' + row.name} disabled={locked} onPress={remove}><Icon name="trash" size={17}/></Action>}
    </View>
    {row.unmatched ? <>
      <Text style={c.note}>{unmatchedHint[row.unmatched.reason]} {row.unmatched.line}</Text>
      <View style={c.row}><Action disabled={locked} onPress={replace}>Choose exercise</Action>
        {row.unmatched.reason !== 'duplicate' && <Action disabled={locked} onPress={create}>Create</Action>}</View>
    </> : row.check ? <Text style={c.note}>{CHECK_HINT} {row.check}</Text> : row.detail && <Text style={c.note}>{row.detail}</Text>}
    {open && <>
      <View style={[c.row,s.fields]}>{(['sets','targetReps','weight'] as const).map((field,i) => {
        const label = ['Sets','Reps','Weight (' + units + ')'][i]!
        const value = Number(row[field].replace(',','.'))
        const step = i === 2 ? weightStep(units) : 1
        const max = i === 0 ? 20 : i === 1 ? 1000 : units === 'kg' ? 2000 : 4409.25
        const patch = (text: string) => update({ [field]: text.replace(',','.'), check: null })
        return <View key={field} style={c.grow}>
          <Text style={[c.note,s.center]}>{label}</Text>
          <SelectOnFocusInput value={row[field]} placeholder="—" accessibilityLabel={label} editable={!locked}
            {...fieldColors} placeholderTextColor={colors.muted} keyboardType={i === 2 ? 'decimal-pad' : 'number-pad'} onChangeText={patch}
            onFocus={() => focus(true)} onBlur={() => focus(false)} style={s.field}/>
          <View style={[c.row,s.steps]}>{[-1,1].map(by => {
            const next = value + step * by
            return <Pressable key={by} accessibilityRole="button" disabled={locked || !Number.isFinite(next) || next < (i === 0 ? 1 : 0) || next > max}
              accessibilityLabel={(by < 0 ? 'Decrease ' : 'Increase ') + label} style={[c.action,c.grow]} onPress={() => patch(String(+next.toFixed(4)))}>
              <Text style={c.body}>{by < 0 ? '−' : '+'}</Text></Pressable>
          })}</View>
        </View>
      })}</View>
      <View style={c.row}>
        {move && <Action disabled={locked} onPress={move}><Icon name="arrow-up-down" size={15} color={colors.text}/><Text style={c.label}>Move</Text></Action>}
        {!row.unmatched && <Action disabled={locked} onPress={replace}>Replace</Action>}
        <Action disabled={locked || !Number(row.weight)} onPress={() => update({ weight: '', check: null })}>Auto weight</Action>
      </View>
      {!row.unmatched && <Source key={JSON.stringify([uid,row.exerciseId,row.exerciseSource])} uid={uid} row={row} units={units}/>}
    </>}
  </View>
}

const s = StyleSheet.create({
  heading: { ...c.label, fontSize: 17, fontFamily: 'InstrumentSans_600SemiBold', letterSpacing: -.4 },
  head: { minHeight: 61, paddingVertical: 8 },
  open: { paddingBottom: 14 },
  weight: { minWidth: 75, textAlign: 'right' },
  fields: { gap: 12 },
  center: { textAlign: 'center', fontSize: 13 },
  field: { ...c.title, fontSize: 27, textAlign: 'center', padding: 0, minHeight: 48 },
  steps: { backgroundColor: colors.surfaceRaised, borderRadius: 11, gap: 0 },
})
