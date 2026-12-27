import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { weekCountLabel } from '../../src/lib/workoutCopy'
import { pluralize } from '../../src/lib/pluralize'
import { formatAverageBasis, formatCountChange, formatPercentChange, previousPeriodLabel, type AllExercisesSummary, type ExerciseSummaryRow } from '../../src/shared/progress'
import { addLocalDays, formatWeekRange } from '../../src/shared/week'
import { formatCompactVolume, formatShortVolume, kgToDisplayWeight, type WeightUnits } from '../../src/shared/weightUnits'
import { barCeiling, changeCounts, changeSegments, type Change } from '../../src/shared/results'
import { BottomSheet } from './BottomSheet'
import { colors } from './theme'
import { Icon } from './icons'
import { LiftRow } from './LiftResults'

export function ResultsOverview({ summary, units, days, week, exercises, open }: {
  summary: AllExercisesSummary; units: WeightUnits; days: number; week: { done: number; goal: number; content: ReactNode } | null
  exercises: (filter: Change | null) => void; open: (row: ExerciseSummaryRow) => void
}) {
  const [picked, pick] = useState<number | null>(null)
  const [sheet, show] = useState<'week' | 'average' | null>(null)
  const { weeks, exercises: rows, averageVolume, averageDelta } = summary
  const selected = weeks.find(w => w.weekStart === picked)
  const volume = selected ? selected.volume : summary.headlineVolume
  const values = weeks.map(w => kgToDisplayWeight(w.volume, units))
  const max = barCeiling(values)
  const groups = changeCounts(rows)
  const label = selected ? formatWeekRange([new Date(selected.weekStart), addLocalDays(new Date(selected.weekStart), 6)])
    : averageVolume !== null ? 'Avg. weekly volume' : summary.headlineVolume === null ? 'Weekly volume' : 'Volume this week'
  return <View>
    <View style={s.stats}>
      <View style={{ flex: 1 }}>
        <Pressable style={s.label} disabled={!selected && averageVolume === null} onPress={() => selected ? pick(null) : show('average')}>
          <Text style={s.dim}>{label}</Text>{selected ? <Icon name="close" /> : averageVolume !== null && <Icon name="info" size={14} />}
        </Pressable>
        <Text style={s.number} numberOfLines={1} adjustsFontSizeToFit>{volume === null ? '—' : <>{Math.round(kgToDisplayWeight(volume, units)).toLocaleString('en-US')}<Text style={s.unit}> {units}</Text></>}</Text>
        {!selected && averageDelta !== null && <Text style={s.small}>{formatPercentChange(averageDelta)} vs {previousPeriodLabel(days)}</Text>}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={s.dim}>Workouts</Text><Text style={[s.number, { fontSize: 28 }]}>{summary.workouts}{summary.limited === 'current' && '+'}</Text>
        {summary.comparable && <Text style={s.small}>{formatCountChange(summary.workouts - summary.previousWorkouts)}</Text>}
      </View>
    </View>
    {weeks.length > 1 && <View style={s.chart}>
      <View style={s.labels}>{[max, max / 2, 0].map(value => <Text style={s.small} key={value}>{formatShortVolume(value, 'kg')}</Text>)}</View>
      <View style={s.plot}>
        <View style={s.grid} />
        {averageVolume !== null && <View style={[s.grid, { bottom: `${kgToDisplayWeight(averageVolume, units) / max * 100}%`, borderColor: colors.secondary, borderStyle: 'dashed' }]} />}
        {weeks.map((w, index) => <Pressable key={w.weekStart} style={s.column} accessibilityRole="button"
          accessibilityLabel={`${w.weekLabel} · ${formatCompactVolume(w.volume, units)}`} accessibilityState={{ selected: selected === w }}
          onPress={() => pick(selected === w ? null : w.weekStart)}>
          <View style={[s.bar, { height: `${values[index]! / max * 100}%`, opacity: selected && selected !== w ? 0.35 : 1, backgroundColor: w.current ? colors.mutedSoft : colors.accent }]} />
        </Pressable>)}
      </View>
      <View style={s.xAxis}><Text style={s.small}>{weeks[0]?.weekLabel}</Text>{weeks.length > 4 && <Text style={s.small}>{weeks[Math.floor(weeks.length / 2)]?.weekLabel}</Text>}<Text style={s.small}>This week</Text></View>
    </View>}
    {week && <Pressable accessibilityRole="button" style={[s.link, s.borders]} onPress={() => show('week')}>
      <Text style={s.heading}>This week</Text>
      <Text style={s.value}>{weekCountLabel(week.done, week.goal)} {pluralize(Math.max(week.goal, week.done), 'workout', 'workouts')}</Text>
      <Icon name="chevron-right" />
    </Pressable>}
    <Pressable accessibilityRole="button" style={[s.link, { marginTop: 12 }]} onPress={() => exercises(null)}>
      <Text style={s.heading}>Best sets</Text><Text style={s.value}>All {rows.length}</Text><Icon name="chevron-right" />
    </Pressable>
    {summary.exercisesCompared ? <>
      <Text style={s.small}>First vs latest session · {days === 365 ? 'Year' : days + ' days'}</Text>
      <View style={s.strip}>{changeSegments(groups).map(({ label, key, size }) => <View key={key} style={{ flex: size, backgroundColor: { Improved: colors.accent, Unchanged: colors.mutedSoft, Declined: colors.track }[label], borderRadius: 2 }} />)}</View>
      <View style={s.groups}>{groups.map(({ label, count }) => <Pressable accessibilityRole="button" key={label} disabled={!count} onPress={() => exercises(label)}>
        <Text style={s.count}>{count}</Text>
        <View style={s.group}><Text style={s.dim}>{label}</Text><Icon name="chevron-right" size={13} /></View>
      </Pressable>)}</View>
    </> : rows.slice(0, 3).map(row => <LiftRow key={row.key} row={row} units={units} simple onPress={() => open(row)} />)}
    {sheet && <BottomSheet title={sheet === 'week' ? 'This week' : 'Avg. weekly volume'} onClose={() => show(null)}>
      {() => sheet === 'week' && week ? week.content : <Text style={s.dim}>{formatAverageBasis(summary)}</Text>}
    </BottomSheet>}
  </View>
}

const regular = 'InstrumentSans_400Regular'
const s = StyleSheet.create({
  stats: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 15, paddingBottom: 30, gap: 12 },
  label: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, marginVertical: -11 },
  dim: { color: colors.muted, fontFamily: regular, fontSize: 15, lineHeight: 22 },
  small: { color: colors.muted, fontFamily: regular, fontSize: 13 },
  number: { color: colors.text, fontSize: 38, fontFamily: 'InstrumentSans_700Bold', lineHeight: 48, letterSpacing: -1.6, marginTop: 4 },
  unit: { color: colors.secondary, fontSize: 19, letterSpacing: -0.5, fontFamily: 'InstrumentSans_500Medium' },
  chart: { paddingLeft: 42, paddingBottom: 20 },
  labels: { position: 'absolute', top: -9, height: 146, left: 0, width: 34, justifyContent: 'space-between', alignItems: 'flex-end' },
  plot: { flexDirection: 'row', height: 128, borderColor: colors.line, borderTopWidth: 1, borderBottomWidth: 1 },
  grid: { position: 'absolute', width: '100%', bottom: '50%', borderTopWidth: 1, borderColor: colors.line },
  column: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  bar: { width: '76%', maxWidth: 44, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  xAxis: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: 9 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  borders: { borderColor: colors.line, borderTopWidth: 1, borderBottomWidth: 1, minHeight: 58 },
  heading: { flex: 1, color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 19, letterSpacing: -0.65 },
  value: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 16, letterSpacing: -0.4 },
  strip: { flexDirection: 'row', gap: 4, marginTop: 19, height: 13 },
  groups: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 },
  group: { flexDirection: 'row', alignItems: 'center' },
  count: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 24 },
})
