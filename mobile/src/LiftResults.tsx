import { memo, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react'
import { Pressable, type ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native'
import Svg, { Circle, Line, Polyline, Text as SvgText } from 'react-native-svg'
import type { ExerciseSummaryRow } from '../../src/shared/progress'
import { chartPoints, describeChange, liftChart, liftDetail, measureSet, shortDate, sortOptions, visibleLifts, type ResultsView } from '../../src/shared/results'
import type { WeightUnits } from '../../src/shared/weightUnits'
import { pluralize } from '../../src/lib/pluralize'
import { ResultPicker } from './ResultPicker'
import { Icon } from './icons'
import { colors, fieldColors } from './theme'

type Props = { view: ResultsView; update: (next: Partial<ResultsView>) => void; units: WeightUnits }

function Trend({ values, large, onSelect, whole }: {
  values: number[]; large?: boolean; onSelect?: (index: number) => void; whole?: boolean
}) {
  const { markers, viewBox, select, line, ticks } = chartPoints(values, large, whole)
  const size = useRef({ width: 0, height: 0 })
  const graph = <Svg width={large ? '100%' : 54} height={large ? 136 : 28} viewBox={viewBox} pointerEvents="none">
    {large && ticks.map(({ value, y }) => <Line key={value} x1={-12} y1={y} x2={298} y2={y} stroke={colors.line} />)}
    {large && ticks.map(({ value, y }) => <SvgText key={value} x={-23} y={y + 4} textAnchor="end" fill={colors.muted} fontSize={13}>{value.toLocaleString('en-US')}</SvgText>)}
    <Polyline points={line} fill="none" stroke={colors.accent} strokeWidth={large ? 2.2 : 8} />
    {markers.map(({ x, y }, i) => <Circle key={i} cx={x} cy={y} r={large ? 4 : 11} fill={colors.accent} stroke={colors.background} />)}
  </Svg>
  if (!onSelect) return graph
  return <Pressable accessible={false} onLayout={event => { size.current = event.nativeEvent.layout }}
    onPress={({ nativeEvent }) => {
      const index = select(nativeEvent.locationX, nativeEvent.locationY, size.current.width, size.current.height)
      if (index !== null) onSelect(index)
    }}>{graph}</Pressable>
}

export const LiftRow = memo(function LiftRow({ row, units, onPress, simple, showChart = true }: {
  row: ExerciseSummaryRow; units: WeightUnits; onPress: (row: ExerciseSummaryRow) => void; simple?: boolean; showChart?: boolean
}) {
  const latest = row.history.at(-1)!
  const chart = !simple && showChart && row.change ? liftChart(row, 'load', units).trend : false
  return <Pressable accessibilityRole="button" onPress={() => onPress(row)} style={s.lift}>
    <View style={s.grow}>
      <Text style={s.name}>{row.exerciseName}</Text>
      {!simple && <Text style={s.caption}>{shortDate(latest.finishedAt)} · {row.sessions} {pluralize(row.sessions, 'session', 'sessions')}</Text>}
    </View>
    {chart && chart.length > 1 && <Trend values={chart} />}
    <View style={s.end}>
      <Text style={s.amount}>{measureSet(row.best, units, row.assisted)}</Text>
      {!simple && row.change && <Text style={s.caption}>{describeChange(row.change, units)}</Text>}
    </View>
    <Icon name="chevron-right" />
  </Pressable>
})

export function LiftList({ rows, view, update, units, open }: Props & { rows: ExerciseSummaryRow[]; open: (row: ExerciseSummaryRow) => void }) {
  const { width } = useWindowDimensions()
  const showChart = width >= 360
  const comparable = rows.some(row => row.change)
  const list = useMemo(() => visibleLifts(rows, view), [rows, view])
  const first = rows[0]?.history[0]
  const single = first && rows.every(row => row.sessions === 1 && row.history[0]?.workoutId === first.workoutId)
  return <View>
    <View style={[s.row, s.tools]}>
      <View style={s.search}><Icon name="search" size={18} />
        <TextInput accessibilityLabel="Find exercise" placeholder="Find exercise" {...fieldColors} placeholderTextColor={colors.secondary}
          value={view.search} autoCapitalize="none" onChangeText={search => update({ search })} style={s.input} />
        {!!view.search && <Pressable accessibilityLabel="Clear search" accessibilityRole="button" hitSlop={10} onPress={() => update({ search: '' })}><Icon name="close" size={18} /></Pressable>}
      </View>
      <ResultPicker title="Sort by" value={!comparable && view.sort === 'Biggest gain' ? 'Recent' : view.sort} options={sortOptions(comparable)} onChange={sort => update({ sort })} />
    </View>
    <View style={[s.row, s.head]}>
      <Text style={s.heading}>{list.length} {pluralize(list.length, 'exercise', 'exercises')}</Text>
      {view.filter ? <Pressable style={s.filter} onPress={() => update({ filter: null })}><Text style={s.caption}>{view.filter}</Text><Icon name="close" /></Pressable>
        : <Text style={s.legend}>{single ? [shortDate(first.finishedAt), first.label].filter(Boolean).join(' · ') : comparable ? 'Latest vs first session' : ''}</Text>}
    </View>
    {list.map(row => <LiftRow key={row.key} row={row} units={units} simple={single} showChart={showChart} onPress={open} />)}
    {!list.length && <Pressable style={s.filter} onPress={() => update({ search: '', filter: null })}><Text style={s.amount}>Clear filters</Text></Pressable>}
  </View>
}

export function LiftDetail({ row, units, view, update, range, workout, scroll, contentRef }: Props & {
  scroll: RefObject<ScrollView | null>; contentRef: RefObject<View>
  row: ExerciseSummaryRow; range: ReactNode; workout?: (id: string) => void
}) {
  const detail = liftDetail(row, view.metric, units)
  const selected = useRef<View>(null)
  const fromChart = useRef(false)
  useLayoutEffect(() => {
    if (!fromChart.current) return
    fromChart.current = false
    const frame = requestAnimationFrame(() => {
      const node = selected.current
      if (!node || !contentRef.current) return
      node.measureLayout(contentRef.current, (_x, y) => {
        if (node === selected.current) scroll.current?.scrollTo({ y: Math.max(0, y - 16), animated: false })
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [contentRef, scroll, view.open])
  const expanded = view.open ?? (row.sessions === 1 ? [row.history[0]!.workoutId] : [])
  const toggle = (id: string) => update({ open: expanded.includes(id) ? expanded.filter(item => item !== id) : [...expanded, id] })
  return <View>
    <Text accessibilityRole="header" style={s.title}>{row.exerciseName}</Text>
    <Text style={s.subtitle}>{detail.subtitle}</Text>
    <View style={[s.row, { marginTop: 29 }]}>
      {detail.hasVolume ? <View style={s.switch}>
        {(['load', 'volume'] as const).map(metric => <Pressable key={metric} accessibilityRole="button" accessibilityState={{ selected: metric === view.metric }}
          style={[s.tab, metric === view.metric && s.active]} onPress={() => update({ metric })}>
          <Text style={[s.tabLabel, metric === view.metric && s.chosen]}>{metric === 'volume' ? 'Volume' : detail.name}</Text>
        </Pressable>)}
      </View> : <Text style={s.name}>{detail.name}</Text>}
      {range}
    </View>
    <View style={[s.row, s.value]}>
      <Text style={s.main}>{detail.value.split(' ')[0]} <Text style={s.units}>{detail.value.split(' ').slice(1).join(' ')}</Text></Text>
      <Text style={[s.caption, { flexShrink: 1, textAlign: 'right' }]}>{detail.difference}</Text>
    </View>
    {!!detail.trend.length && <View style={{ paddingBottom: 25 }}>
      <Trend values={detail.trend} whole={detail.name === 'Reps'} large onSelect={index => {
        fromChart.current = true
        update({ open: [row.history[index]!.workoutId] })
      }} />
      <View style={[s.row, { paddingLeft: 44 }]}><Text style={s.caption}>{detail.start}</Text>{detail.start !== detail.end && <Text style={s.caption}>{detail.end}</Text>}</View>
    </View>}
    <View style={[s.row, s.sessionHead]}><Text style={s.heading}>Sessions</Text><Text style={s.legend}>{detail.volume ? 'Volume' : 'Best set'}{row.sessions > 1 && ' · vs last time'}</Text></View>
    {detail.sessions.map(session => {
      const open = expanded.includes(session.workoutId)
      return <View key={session.workoutId} ref={open && expanded.length === 1 ? selected : undefined} style={s.rule}>
        <Pressable style={s.session} accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => toggle(session.workoutId)}>
          <View style={s.grow}><Text style={s.name}>{session.date}</Text><Text style={s.caption}>{session.label && session.label + ' · '}{session.totalSets} {pluralize(session.totalSets, 'set', 'sets')}</Text></View>
          <View style={s.end}><Text style={s.amount}>{session.value}</Text>{!!session.difference && <Text style={s.caption}>{session.difference}</Text>}</View>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} />
        </Pressable>
        {open && <>
          {session.sets?.map((set, index) => <View key={index} style={[s.row, s.set]}>
            <Text style={s.caption}>Set {index + 1}</Text><Text style={s.amount}>{measureSet(set, units, row.assisted)}</Text>
          </View>)}
          {workout && <Pressable accessibilityRole="button" style={s.workout} onPress={() => workout(session.workoutId)}><Text style={s.amount}>View workout</Text><Icon name="chevron-right" /></Pressable>}
        </>}
      </View>
    })}
  </View>
}

const regular = 'InstrumentSans_400Regular'
const medium = 'InstrumentSans_500Medium'
const semi = 'InstrumentSans_600SemiBold'
const rule = { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line }
const session = { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 74, paddingVertical: 10 } as const
const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  grow: { flex: 1 },
  end: { maxWidth: '43%', alignItems: 'flex-end' },
  rule, session,
  lift: { ...rule, ...session },
  name: { fontFamily: semi, fontSize: 17, color: colors.text, letterSpacing: -0.5 },
  caption: { color: colors.muted, fontFamily: regular, fontSize: 14, marginTop: 3 },
  amount: { color: colors.accent, fontFamily: medium, fontSize: 16, letterSpacing: -0.32 },
  tools: { gap: 16, paddingTop: 5, marginBottom: 20 },
  search: { flex: 1, height: 48, borderRadius: 13, backgroundColor: colors.surfaceRaised, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: { flex: 1, color: colors.text, fontSize: 16, fontFamily: regular, minHeight: 44 },
  head: { minHeight: 38 },
  heading: { color: colors.text, fontFamily: semi, fontSize: 19, letterSpacing: -0.65 },
  legend: { color: colors.muted, fontFamily: regular, fontSize: 14, marginRight: 20, flexShrink: 1 },
  filter: { gap: 4, flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  title: { color: colors.text, fontSize: 34, letterSpacing: -1.7, fontFamily: 'InstrumentSans_700Bold', paddingTop: 18 },
  subtitle: { color: colors.secondary, fontSize: 15, marginTop: 7, fontFamily: regular },
  switch: { flexDirection: 'row', padding: 3, borderRadius: 12, backgroundColor: colors.backgroundDeep, maxWidth: 215, flex: 1 },
  active: { backgroundColor: colors.choiceSelected },
  tab: { flex: 1, minHeight: 38, justifyContent: 'center', alignItems: 'center', borderRadius: 9 },
  tabLabel: { color: colors.secondary, fontFamily: regular, fontSize: 15 },
  chosen: { color: colors.text, fontFamily: semi },
  value: { paddingVertical: 25 },
  main: { color: colors.text, fontFamily: 'InstrumentSans_700Bold', fontSize: 33, letterSpacing: -1.2 },
  units: { color: colors.secondary, fontFamily: medium, fontSize: 19, letterSpacing: -0.4 },
  sessionHead: { borderTopWidth: 1, borderColor: colors.lineStrong, paddingTop: 16 },
  set: { minHeight: 36, paddingRight: 22 },
  workout: { minHeight: 52, flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8 },
})
