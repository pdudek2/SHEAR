import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { CHECK_HINT, unmatchedHint } from '../../src/shared/planImport'
import { pluralize } from '../../src/lib/pluralize'
import type { EditorDay, EditorExercise, PlanDraft } from './planEditor'
import { Icon } from './icons'
import { colors } from './theme'

export function PlanReview({ draft, day, onDay, onMatch, onEdit, onText, onSave, disabled, busy, error }: {
  draft: PlanDraft; day: EditorDay; onDay: (day: EditorDay) => void; onMatch: (exercise: EditorExercise) => void
  onEdit: () => void; onText: () => void; onSave: () => void; disabled: boolean; busy: boolean; error: string | null
}) {
  const count = draft.days.reduce((n, d) => n + d.exercises.length, 0)
  const pending = draft.days.find(d => d.exercises.some(row => row.unmatched))
  const row = pending?.exercises.find(item => item.unmatched)
  const locked = busy || !!draft.pending
  return <>
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.bar}>
        <Pressable accessibilityRole="button" disabled={locked} style={styles.action} onPress={onText}><Icon name="chevron-left" /><Text style={styles.link}>Plan text</Text></Pressable>
        <Pressable accessibilityRole="button" style={styles.action} onPress={onEdit}><Text style={styles.link}>Edit plan</Text></Pressable>
      </View>
      <Text accessibilityRole="header" style={styles.title}>{draft.name || 'Pasted plan'}</Text>
      <Text style={styles.copy}>{draft.days.length} {pluralize(draft.days.length, 'day', 'days')} · {count} {pluralize(count, 'exercise', 'exercises')}</Text>
      {draft.skipped?.map((item, index) => <Text style={styles.warning} key={index}>{item.line} · {item.reason}</Text>)}
      <ScrollView horizontal style={styles.tabs}>
        {draft.days.map((item, i) => <Pressable key={item.rowId} accessibilityRole="tab" disabled={locked} accessibilityState={{ selected: day === item }}
          style={[styles.tab, day === item && styles.selected]} onPress={() => onDay(item)}>
          <Text style={[styles.name, day !== item && { color: colors.muted }]}>{item.name || `Day ${i + 1}`}</Text>
        </Pressable>)}
      </ScrollView>
      {day.exercises.map(item => <Pressable key={item.rowId} accessibilityRole="button" disabled={locked} style={styles.row} onPress={() => item.unmatched ? onMatch(item) : onEdit()}>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{item.name}</Text>
          {item.unmatched?.reason === 'duplicate' && <Text style={styles.warning}>{unmatchedHint.duplicate}</Text>}
          {item.check ? <Text style={styles.warning}>{CHECK_HINT} · {item.check}</Text> : !!item.detail && <Text style={styles.copy}>{item.detail}</Text>}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.link}>{item.sets} × {item.targetReps}</Text>
          {!!item.weight && <Text style={styles.copy}>{item.weight} {draft.units}</Text>}
        </View>
        <Icon name="chevron-right" size={16} />
      </Pressable>)}
    </ScrollView>
    <View style={styles.dock}>
      {error && <Text accessibilityRole="alert" style={styles.warning}>{error}</Text>}
      <Pressable accessibilityRole="button" disabled={row ? locked : disabled} style={[styles.save, (row ? locked : disabled) && { opacity: 0.6 }]}
        onPress={() => { if (pending && row) { onDay(pending); onMatch(row) } else onSave() }}>
        <Text style={styles.label}>{row ? `Match “${row.name}”` : busy ? 'Saving…' : draft.pending ? 'Retry save' : 'Save plan'}</Text>
      </Pressable>
    </View>
  </>
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, paddingBottom: 24 },
  bar: { minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  action: { flexDirection: 'row', gap: 6, alignItems: 'center', minHeight: 44 },
  title: { color: colors.text, fontSize: 37, letterSpacing: -1.9, fontFamily: 'InstrumentSans_700Bold', marginVertical: 12 },
  copy: { color: colors.muted, fontSize: 15, fontFamily: 'InstrumentSans_400Regular' },
  link: { color: colors.text, fontSize: 16, fontFamily: 'InstrumentSans_500Medium' },
  tabs: { marginTop: 16, marginBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  tab: { minHeight: 56, marginRight: 26, justifyContent: 'center' },
  selected: { borderBottomWidth: 2, borderColor: colors.accent },
  name: { color: colors.text, fontSize: 19, letterSpacing: -0.5, fontFamily: 'InstrumentSans_600SemiBold' },
  row: { minHeight: 76, flexDirection: 'row', alignItems: 'center', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  warning: { color: colors.warning, fontFamily: 'InstrumentSans_400Regular', fontSize: 14 },
  dock: { padding: 20, gap: 8 },
  save: { paddingHorizontal: 12, minHeight: 54, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  label: { fontSize: 17, fontFamily: 'InstrumentSans_600SemiBold', color: colors.onPrimary },
})
