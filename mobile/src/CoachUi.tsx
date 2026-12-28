import type { ReactNode } from 'react'
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { BottomSheet } from './BottomSheet'
import { Icon } from './icons'
import { colors } from './theme'
import { planPrivacy, privacyCopy } from '../../src/shared/coachPreview'
import { COACH_PLAN_COST } from '../../src/shared/coachQuota'

import first from '../../src/assets/coach/day1.webp'
import second from '../../src/assets/coach/day2.webp'
import third from '../../src/assets/coach/day3.webp'
import journal from '../../src/assets/coach/journal.webp'

const rooms = [first, second, third]
export function Art({ day, editing, children }: { day?: number; editing?: boolean; children: ReactNode }) {
  const { width } = useWindowDimensions()
  const minHeight = Math.min(width, 480) * (editing ? .31 : day == null ? .35 : .37)
  return <View style={{ marginHorizontal: -20, minHeight, justifyContent: 'center', paddingHorizontal: 20 }}>
    <Image accessible={false} fadeDuration={0} source={day == null ? journal : rooms[day % 3]}
      resizeMode="stretch" style={[StyleSheet.absoluteFill, { width, height: minHeight }]} />
    {children}
  </View>
}
export function Action({ children, primary, disabled, onPress, label }: {
  children: ReactNode; primary?: boolean; disabled?: boolean; onPress: () => void; label?: string
}) {
  return <Pressable accessibilityLabel={label} accessibilityRole="button" disabled={disabled} accessibilityState={{ disabled }}
    onPress={onPress} style={({ pressed }) => [c.action, primary && c.primary, (pressed || disabled) && c.dim]}>
    {typeof children === 'string' ? <Text style={[c.label, primary && c.onPrimary]}>{children}</Text> : children}
  </Pressable>
}
export function Privacy({ plan, close, open }: { plan?: boolean; close: () => void; open: () => void }) {
  return <BottomSheet title="Data shared with AI" onClose={close}>{dismiss => <>
    <Text style={c.body}>{plan ? planPrivacy : privacyCopy}</Text>
    <Pressable accessibilityRole="link" style={c.action} onPress={() => dismiss(open)}><Text style={c.label}>Privacy policy</Text></Pressable>
  </>}</BottomSheet>
}
export function Usage({ plan, available, open, own }: { plan?: boolean; available: string | null; open: () => void; own: boolean }) {
  const cost = 'Uses ' + COACH_PLAN_COST + ' messages'
  return <View style={c.row}>
    <Pressable accessibilityRole="button" onPress={open} style={[c.row, { minHeight: 44 }]}>
      {!plan && <Icon name="info" size={15}/>}<Text style={[c.note, plan && c.bright]}>{plan && !own ? cost : 'Data shared with AI'}</Text>
      {plan && <Icon name="info" size={15}/>}
    </Pressable>
    <Text style={[c.note, { flexShrink: 1, textAlign: 'right' }]}>{own ? 'Your OpenRouter key' : available}</Text>
  </View>
}

export const c = StyleSheet.create({
  grow: { flex: 1 }, dim: { opacity: .46 }, content: { paddingHorizontal: 20, paddingBottom: 24 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 7 },
  line: { borderBottomWidth: 1, borderColor: colors.line },
  action: { flexDirection: 'row', minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', gap: 6 },
  primary: { minHeight: 50, flex: 1, borderRadius: 12, backgroundColor: colors.primaryEnd, paddingHorizontal: 12 },
  onPrimary: { color: colors.onPrimary, fontSize: 16, fontFamily: 'InstrumentSans_700Bold' },
  title: { color: colors.textStrong, fontSize: 30, letterSpacing: -1.3, fontFamily: 'InstrumentSans_700Bold', lineHeight: 35 },
  label: { color: colors.text, fontSize: 15, fontFamily: 'InstrumentSans_500Medium' },
  bold: { color: colors.textStrong, fontSize: 17, letterSpacing: -.4, fontFamily: 'InstrumentSans_600SemiBold' },
  body: { color: colors.text, fontSize: 16, fontFamily: 'InstrumentSans_400Regular', lineHeight: 23 },
  note: { color: colors.muted, fontSize: 14, fontFamily: 'InstrumentSans_400Regular', lineHeight: 20 },
  bright: { color: colors.text }, error: { color: colors.warning, fontSize: 14, lineHeight: 20 },
  dock: { paddingHorizontal: 20, paddingBottom: 10, backgroundColor: colors.background },
  input: { color: colors.textStrong, minHeight: 46, flex: 1, fontSize: 16, fontFamily: 'InstrumentSans_400Regular' },
})
