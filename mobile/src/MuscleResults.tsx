import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Polygon } from 'react-native-svg'
import { getMuscleLabel } from '../../src/lib/exerciseLabels'
import { counted, muscleReport, type MuscleProps } from '../../src/shared/muscles'
import { shortDate } from '../../src/shared/results'
import { BottomSheet } from './BottomSheet'
import { Icon } from './icons'
import { colors } from './theme'

function Mark({ assist = false }: { assist?: boolean }) {
  return <Svg width={16} height={9}><Polygon points="3,0 16,0 13,9 0,9" fill={assist ? colors.mutedSoft : colors.accent} /></Svg>
}

function SetBar({ primary, sets, max }: { primary: number; sets: number; max: number }) {
  const cut = primary / max * 156
  const end = sets / max * 156
  return <View style={s.fill}>
    <Svg width="100%" height={11} viewBox="0 0 160 11" preserveAspectRatio="none">
      {primary > 0 && <Polygon points={`4,0 ${cut + 4},0 ${cut},11 0,11`} fill={colors.accent} />}
      {sets > primary && <Polygon points={`${cut + 4},0 ${end + 4},0 ${end},11 ${cut},11`} fill={colors.mutedSoft} />}
    </Svg>
  </View>
}

export function MuscleResults({ summary, view, update, open, select, range, workout }: MuscleProps & { range: ReactNode }) {
  const [info, setInfo] = useState(false)
  const { muscle, week } = view
  const { count, rows, average, label, unit, basis, current, bars, peak, lifts, example, workouts } = muscleReport(summary, muscle, week)
  const legend = <View style={[s.row, s.legend]}>
    <View style={s.row}><Mark /><Text style={s.dim}>{muscle ? counted(count.primary) + ' primary' : 'Primary'}</Text></View>
    <View style={[s.row, s.fill]}><Mark assist /><Text style={s.dim}>{muscle ? counted(count.assisting) + ' assisting' : 'Assisting × ½'}</Text></View>
    <Pressable accessibilityRole="button" accessibilityLabel="How sets are counted" style={s.info} onPress={() => setInfo(true)}>
      <Icon name="info" size={16} />
    </Pressable>
  </View>
  return <>
    {muscle ? <>
      <View style={[s.row, s.titleRow]}><Text accessibilityRole="header" style={[s.title, s.fill]}>{getMuscleLabel(muscle)}</Text>{range}</View>
      <View style={[s.row, s.main]}>
        <Text style={[s.title, s.fill, { fontSize: 37 }]}>{counted(count.sets)}<Text style={s.unit}> sets</Text></Text>
        <Pressable style={[s.row, s.clear]} accessibilityRole="button" disabled={average || week === null} onPress={() => update({ week: null })}>
          <Text style={s.dim}>{label}</Text>{week !== null && <Icon name="close" size={14} />}
        </Pressable>
      </View>
      {legend}
      {bars.length > 1 && <View style={s.graph}>
        <View style={s.axis}>{[peak, peak / 2, 0].map(value => <Text style={s.tick} key={value}>{value}</Text>)}</View>
        <View style={s.fill}>
          <View style={s.chart}>
            <View style={s.grid} />
            {bars.map(bar => <Pressable key={bar.weekStart} accessibilityRole="button" accessibilityState={{ selected: bar.selected }}
              accessibilityLabel={bar.weekLabel + ' · ' + counted(bar.sets) + ' sets'} onPress={() => update({ week: bar.selected ? null : bar.weekStart })}
              style={[s.column, !average && !bar.selected && s.faded]}>
              <View style={[s.bar, { height: `${bar.sets / peak * 100}%` }]}>
                <View style={[s.assist, { height: `${bar.assisting / (bar.sets || 1) * 100}%` }]} />
              </View>
            </Pressable>)}
          </View>
          <View style={[s.row, s.dates]}>
            <Text style={s.tick}>{bars[0]!.weekLabel}</Text>{bars.length > 3 && <Text style={s.tick}>{bars[Math.floor(bars.length / 2)]!.weekLabel}</Text>}<Text style={s.tick}>Now</Text>
          </View>
        </View>
      </View>}
      <View style={[s.row, s.heading]}><Text style={[s.strong, s.fill]}>Exercises</Text><Text style={s.dim}>{unit}</Text></View>
      {lifts.map(({ row, primary, sets, detail, ids }, i) => <Pressable key={row.key} accessibilityRole="button"
        style={[s.row, s.source, i > 0 && s.line]} onPress={() => open(row, average ? undefined : ids)}>
        <View style={s.fill}><Text style={s.name}>{row.exerciseName}</Text>
          <View style={[s.row, s.role]}><Mark assist={!primary} /><Text style={s.caption}>{detail}</Text></View>
        </View>
        <Text style={s.strong}>{counted(sets)}</Text><Icon name="chevron-right" />
      </Pressable>)}
      {!lifts.length && <Text style={s.dim}>No sets</Text>}
    </> : <>
      {summary.trainingWeeks > 0 && <View style={s.toggle}>
        {['Weekly average', 'This week'].map((title, i) => {
          const selected = i ? week === current : average
          return <Pressable key={title} accessibilityRole="button" accessibilityState={{ selected }}
            style={[s.tab, selected && s.active]} onPress={() => update({ week: i ? current : null })}>
            <Text style={[s.dim, selected && s.chosen]}>{title}</Text>
          </Pressable>
        })}
      </View>}
      {legend}
      <View style={[s.row, s.heading]}><Text style={[s.dim, s.fill]}>{average ? basis : week === current ? 'Week so far' : label}</Text><Text style={s.dim}>{unit}</Text></View>
      {rows.map(row => <Pressable accessibilityRole="button" key={row.muscle} style={[s.row, s.group]} onPress={() => select(row.muscle)}>
        <Text style={s.groupName}>{row.label}</Text>
        <SetBar primary={row.primary} sets={row.sets} max={rows[0]!.sets} />
        <Text style={[s.strong, s.number]}>{counted(row.sets)}</Text><Icon name="chevron-right" size={16} />
      </Pressable>)}
      {!rows.length && <Text style={s.dim}>No data</Text>}
      {!average && workouts.length > 0 && <><Text style={[s.strong, s.heading]}>Contributing workouts</Text>
        {workouts.map((item, i) => <Pressable accessibilityRole="button" key={item.id} onPress={() => workout(item.id)} style={[s.row, s.source, i > 0 && s.line]}>
          <View style={s.fill}><Text style={s.name}>{item.label}</Text><Text style={s.caption}>{shortDate(item.date)}</Text></View>
          <Text style={s.name}>{item.sets} {item.sets === 1 ? 'set' : 'sets'}</Text><Icon name="chevron-right" />
        </Pressable>)}
      </>}
    </>}
    {info && <BottomSheet title="How sets are counted" onClose={() => setInfo(false)}>{close => <>
      <Text style={[s.dim, s.pad]}>Primary × 1 · Assisting × ½</Text>
      {example && <>
        <Text style={[s.name, s.line, s.pad]}>{example.name} · {example.sets} {example.sets === 1 ? 'set' : 'sets'}</Text>
        {example.groups.map((group, i) => <View key={group} style={[s.row, s.formula]}><Mark assist={!!i} />
          <Text style={[s.name, s.fill]}>{getMuscleLabel(group)}</Text><Text style={s.dim}>{example.sets} × {i ? '½' : '1'}</Text>
          <Text style={[s.name, s.number]}>{example.sets * (i ? 0.5 : 1)}</Text></View>)}
      </>}
      {average && <Text style={[s.dim, s.pad]}>{basis}</Text>}
      <Pressable accessibilityRole="button" onPress={() => close()} style={s.done}><Text style={[s.name, { color: colors.onPrimary }]}>Done</Text></Pressable>
    </>}</BottomSheet>}
  </>
}

const semi = 'InstrumentSans_600SemiBold'
const regular = 'InstrumentSans_400Regular'
const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 }, fill: { flex: 1 },
  titleRow: { minHeight: 44, marginTop: 18 }, main: { marginTop: 14 },
  title: { fontSize: 34, color: colors.text, fontFamily: 'InstrumentSans_700Bold', letterSpacing: -1.7 },
  unit: { fontFamily: 'InstrumentSans_500Medium', fontSize: 19, letterSpacing: -0.5, color: colors.secondary },
  clear: { minHeight: 44, gap: 3 },
  assist: { backgroundColor: colors.mutedSoft },
  dim: { fontFamily: regular, fontSize: 15, color: colors.secondary, flexShrink: 1 },
  caption: { fontFamily: regular, color: colors.muted, fontSize: 14, flexShrink: 1 },
  legend: { gap: 16, marginTop: 4 }, info: { width: 44, height: 44, alignItems: 'flex-end', justifyContent: 'center' },
  toggle: { flexDirection: 'row', padding: 3, borderRadius: 12, backgroundColor: colors.backgroundDeep },
  tab: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 9 },
  active: { backgroundColor: colors.choiceSelected }, chosen: { fontFamily: semi, color: colors.text },
  heading: { marginTop: 10, borderTopColor: colors.lineStrong, borderTopWidth: 1, paddingTop: 16, paddingRight: 20, paddingBottom: 6 },
  strong: { fontSize: 19, color: colors.text, fontFamily: semi, letterSpacing: -0.6 },
  group: { minHeight: 48, gap: 4 }, groupName: { width: '28%', color: colors.text, fontSize: 17, fontFamily: 'InstrumentSans_500Medium', letterSpacing: -0.4 },
  number: { minWidth: 43, textAlign: 'right' },
  name: { fontFamily: semi, color: colors.text, fontSize: 17, letterSpacing: -0.5 },
  role: { marginTop: 4 }, source: { minHeight: 62, paddingVertical: 7 }, line: { borderTopWidth: 1, borderTopColor: colors.line },
  graph: { flexDirection: 'row', paddingTop: 19, paddingBottom: 10 },
  axis: { width: 32, paddingRight: 9, height: 132, marginTop: -8, justifyContent: 'space-between', alignItems: 'flex-end' },
  tick: { color: colors.muted, fontFamily: regular, fontSize: 13 },
  chart: { flexDirection: 'row', height: 116, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line },
  grid: { position: 'absolute', top: '50%', height: 1, width: '100%', backgroundColor: colors.line },
  column: { justifyContent: 'flex-end', alignItems: 'center', flex: 1 }, faded: { opacity: 0.38 },
  bar: { width: '76%', maxWidth: 44, borderTopLeftRadius: 2, borderTopRightRadius: 2, overflow: 'hidden', backgroundColor: colors.accent },
  dates: { justifyContent: 'space-between', paddingTop: 9 },
  formula: { minHeight: 34 }, pad: { paddingVertical: 14 },
  done: { minHeight: 54, marginTop: 14, backgroundColor: colors.accent, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
})
