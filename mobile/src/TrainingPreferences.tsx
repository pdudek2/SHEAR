import { useState } from 'react'
import { Keyboard, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { profileGoals, type ProfileFields } from './profile'
import { BottomSheet } from './BottomSheet'
import { Icon } from './icons'
import { colors } from './theme'

type Props = {
  input: ProfileFields
  locked: boolean
  setup?: boolean
  onChange: (patch: Partial<ProfileFields>) => void
}

export function TrainingPreferences({ input, locked, setup, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const { height, width } = useWindowDimensions()
  const short = height < 680
  const compact = height < 762
  const row = { minHeight: short ? 44 : compact ? 47 : Math.min(57, height * .0665) }
  const goals = (close?: () => void) => profileGoals.map(goal => {
    const selected = input.primaryGoal === goal.value
    return <Pressable key={goal.value} accessibilityRole="button" accessibilityState={{ selected, disabled: locked }}
      disabled={locked} onPress={() => { onChange({ primaryGoal: goal.value }); close?.() }} style={[styles.row, row]}>
      <Text style={[styles.text, selected && styles.selected]}>{goal.label}</Text>
      {selected && <Icon name="check" size={21} color={colors.textStrong} />}
    </Pressable>
  })
  const title = [styles.heading, width <= 368 && { fontSize: 15 }]
  return <>
    {setup ? <>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open, disabled: locked }} disabled={locked}
        style={[styles.row, { marginTop: compact ? 13 : 24, minHeight: short ? 52 : 59 }]}
        onPress={() => { Keyboard.dismiss(); setOpen(true) }}>
        <Text style={title}>Primary goal</Text>
        <View style={styles.selection}>
          <Text style={[title, styles.value]}>{profileGoals.find(goal => goal.value === input.primaryGoal)?.label}</Text>
          <Icon name="chevron-down" size={17} color={colors.secondary} />
        </View>
      </Pressable>
      {open && <BottomSheet title="Primary goal" onClose={() => setOpen(false)}>
        {close => <View>{goals(close)}</View>}
      </BottomSheet>}
    </> : <>
      <Text style={[styles.label, styles.gap]}>Primary goal</Text>
      {goals()}
    </>}
    <View style={{ marginVertical: short ? 16 : compact ? 22 : setup ? 28 : Math.min(42, height * .044) }}>
      <View style={styles.between}>
        <Text style={setup ? styles.heading : styles.label}>Workouts per week</Text>
        {input.weeklyGoal > 7 && <Text style={styles.text}>{input.weeklyGoal}</Text>}
      </View>
      <View style={[styles.numbers, { marginTop: short ? 2 : compact ? 5 : 10 }]}>
        {[1,2,3,4,5,6,7].map(n => {
          const selected = input.weeklyGoal === n
          return <Pressable key={n} accessibilityRole="button" accessibilityState={{ selected, disabled: locked }}
            disabled={locked} onPress={() => onChange({ weeklyGoal: n })} style={[styles.number, { height: compact ? 45 : 52 }]}>
            <Text style={[styles.digit, selected && styles.selected, selected && { fontSize: 27 }]}>{n}</Text>
            {selected && <View style={styles.seam} />}
          </Pressable>
        })}
      </View>
    </View>
    <View style={styles.between}>
      <Text style={setup ? styles.heading : styles.text}>Weight units</Text>
      <View style={styles.toggle}>
        {(['kg', 'lbs'] as const).map(units => <Pressable key={units} accessibilityRole="button" disabled={locked}
          accessibilityState={{ selected: input.units === units, disabled: locked }} onPress={() => onChange({ units })} style={styles.unit}>
          {input.units === units && <View style={styles.thumb} />}
          <Text style={[styles.tabText, input.units === units && styles.selected]}>{units}</Text>
        </Pressable>)}
      </View>
    </View>
  </>
}

const medium = 'InstrumentSans_500Medium'
const semibold = 'InstrumentSans_600SemiBold'
export const preferenceStyles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  numbers: { flexDirection: 'row', marginHorizontal: -8 },
  number: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  digit: { color: colors.secondary, fontSize: 19, fontFamily: medium, includeFontPadding: false },
  seam: { position: 'absolute', bottom: -1, height: 2, width: 25, backgroundColor: colors.seam },
  toggle: { flexDirection: 'row', paddingHorizontal: 3, borderRadius: 13, backgroundColor: colors.backgroundDeep, gap: 1, borderBottomWidth: 1, borderColor: colors.line },
  unit: { minHeight: 44, minWidth: 61, alignItems: 'center', justifyContent: 'center' },
  thumb: { position: 'absolute', inset: 0, marginVertical: 3, borderRadius: 10, borderTopWidth: 1, borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceHigh, experimental_backgroundImage: `linear-gradient(180deg, ${colors.choiceSelected}, ${colors.surfaceHigh})` },
  label: { color: colors.secondary, fontSize: 15, lineHeight: 22, letterSpacing: -.18, fontFamily: medium },
  tabText: { color: colors.secondary, fontSize: 16, fontFamily: medium, letterSpacing: -.4 },
  selected: { color: colors.textStrong, fontFamily: semibold },
  text: { color: colors.text, fontSize: 17, fontFamily: medium, letterSpacing: -.34 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: colors.line },
  gap: { marginBottom: 8 },
})

const styles = StyleSheet.create({
  ...preferenceStyles,
  selection: { flexDirection: 'row', gap: 7, alignItems: 'center' },
  heading: { color: colors.text, fontSize: 16, letterSpacing: -.24, lineHeight: 22, fontFamily: medium },
  value: { color: colors.secondary, fontFamily: 'InstrumentSans_400Regular' },
})
