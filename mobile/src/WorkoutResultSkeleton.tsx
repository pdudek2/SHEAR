import { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { BrandMark } from './icons'
import { colors } from './theme'

// Static placeholder matching SavedWorkoutScreen's post-Finish layout across saving, hand-off, and loading.
export function WorkoutResultSkeleton({ padded = false, status }: { padded?: boolean; status?: string }) {
  return <View
    accessible
    accessibilityLabel={status ?? 'Loading workout summary…'}
    accessibilityLiveRegion="polite"
    accessibilityState={{ busy: true }}
    style={padded ? styles.padded : undefined}
  >
    <View style={styles.hero}>
      <View style={styles.byline}>
        <BrandMark width={23} />
        <View style={[styles.bar, styles.muted, { width: 84, height: 12 }]} />
      </View>
      {status ? <LateStatus>{status}</LateStatus> : <StatusPlaceholder />}
      <View style={styles.heading}>
        <View style={[styles.bar, { width: 148, height: 34 }]} />
        <View style={[styles.bar, styles.muted, { width: 56, height: 20 }]} />
      </View>
    </View>
    <View style={styles.facts}>
      <View style={styles.fact}>
        <View style={[styles.bar, styles.muted, { width: 34, height: 12 }]} />
        <View style={[styles.bar, { width: 26, height: 26 }]} />
      </View>
      <View style={styles.fact}>
        <View style={[styles.bar, styles.muted, { width: 38, height: 12 }]} />
        <View style={[styles.bar, { width: 30, height: 26 }]} />
      </View>
      <View style={[styles.fact, styles.factRight]}>
        <View style={[styles.bar, styles.muted, { width: 72, height: 12 }]} />
        <View style={[styles.bar, { width: 56, height: 26 }]} />
      </View>
    </View>
    <View style={styles.progress} />
    {([116, 148] as const).map((nameWidth, index) => (
      <View key={index} style={styles.row}>
        <View style={styles.rowCopy}>
          <View style={[styles.bar, { width: nameWidth, height: 16 }]} />
          <View style={[styles.bar, styles.muted, { width: index ? 52 : 44, height: 12 }]} />
        </View>
        <View style={[styles.bar, styles.muted, { width: index ? 64 : 74, height: 14 }]} />
      </View>
    ))}
  </View>
}

const StatusPlaceholder = () => <View style={[styles.bar, styles.muted, styles.statusBar]} />

// The session can be gone moments before the server's answer; a status that short is never drawn.
function LateStatus({ children }: { children: string }) {
  const [due, setDue] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setDue(true), 500)
    return () => clearTimeout(timer)
  }, [])
  return due ? <Text style={styles.status}>{children}</Text> : <StatusPlaceholder />
}

const styles = StyleSheet.create({
  padded: { paddingHorizontal: 20 },
  hero: { marginHorizontal: -20, minHeight: 224, paddingHorizontal: 20, backgroundColor: colors.surface },
  byline: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 64 },
  status: { marginTop: 40, fontSize: 15, lineHeight: 20, fontFamily: 'InstrumentSans_400Regular', color: colors.secondary },
  statusBar: { width: 118, height: 14, marginTop: 40, marginBottom: 6 },
  heading: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginTop: 8 },
  facts: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 16 },
  fact: { gap: 6 },
  factRight: { alignItems: 'flex-end' },
  progress: { height: 3, marginHorizontal: 1, backgroundColor: colors.surfaceHigh },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 56, paddingVertical: 6.5, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  rowCopy: { gap: 6 },
  bar: { backgroundColor: colors.surfaceHigh, borderRadius: 6 },
  muted: { backgroundColor: colors.surfaceRaised },
})
