import type { ReactNode } from 'react'
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import fullLight from '../../src/assets/today/full.webp'
import { showLoginLight } from '../../src/shared/entry'
import { BrandMark } from './icons'
import { colors } from './theme'

type Props = {
  title: string
  login?: boolean
  action?: ReactNode
  children: ReactNode
}

export function EntryScreen({ title, login, action, children }: Props) {
  const size = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const h = size.height - insets.top - insets.bottom
  const short = h < 680
  const top = h <= 550 ? 14 : short ? 25 : Math.min(50, h * .056)
  const gap = h <= 550 ? 20 : short ? 47 : h <= 760 ? h * .085 : Math.min(120, h * .134)
  const bottom = action ? short ? 19 : h <= 760 ? 23 : 32 : short ? 27 : Math.min(46, h * .052)
  return <KeyboardAwareScrollView bottomOffset={action ? 24 : login ? 120 : 165} keyboardShouldPersistTaps="handled"
    contentContainerStyle={[s.page, { paddingTop: insets.top + top, paddingBottom: short ? 14 : h * .042, paddingHorizontal: size.width <= 368 ? 19 : 24 }]}>
    {login && showLoginLight && <View pointerEvents="none" style={[s.light, { height: Math.max(190, Math.min(282, h * .33)) }]}>
      <Image source={fullLight} fadeDuration={0} resizeMode="stretch" style={s.image} />
      <View style={[StyleSheet.absoluteFill, s.side]} />
      <View style={[StyleSheet.absoluteFill, s.fade]} />
    </View>}
    <View style={s.brand}>
      <BrandMark width={29} />
      <Text style={s.word}>SHEAR</Text>
      {action}
    </View>
    <Text accessibilityRole="header" style={[s.title, { marginTop: gap, marginBottom: bottom, fontSize: size.width <= 368 ? 33 : 37 }]}>{title}</Text>
    {children}
  </KeyboardAwareScrollView>
}

export function EntryButton({ label, busy, onPress }: { label: string; busy: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" disabled={busy} accessibilityState={{ busy, disabled: busy }}
    onPress={onPress} style={({ pressed }) => [s.primary, (pressed || busy) && s.dim]}>
    <Text style={s.primaryText}>{label}</Text>
  </Pressable>
}

const medium = 'InstrumentSans_500Medium'
const strong = 'InstrumentSans_600SemiBold'
export const entry = StyleSheet.create({
  label: { fontFamily: medium, fontSize: 15, lineHeight: 22, letterSpacing: -.22, color: colors.secondary },
  field: { marginTop: 9, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surfaceRaised,
    borderWidth: 1, borderColor: colors.accent + '14', borderRadius: 12, paddingHorizontal: 15 },
  input: { flex: 1, minHeight: 54, fontFamily: medium, fontSize: 17, letterSpacing: -.2, color: colors.text, padding: 0 },
  focus: { borderColor: colors.secondary },
  error: { marginTop: 6, color: colors.warning, fontFamily: medium, fontSize: 14, lineHeight: 20 },
  hint: { fontFamily: 'InstrumentSans_400Regular', fontSize: 14, lineHeight: 20, color: colors.muted },
  link: { fontFamily: strong, color: colors.text, fontSize: 16 },
  tap: { minHeight: 44, justifyContent: 'center' },
})

const s = StyleSheet.create({
  page: { flexGrow: 1, maxWidth: 470, width: '100%', alignSelf: 'center',
    experimental_backgroundImage: `linear-gradient(180deg, ${colors.surface}, ${colors.background} 58%)` },
  light: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden' },
  image: { width: '128%', height: '100%', opacity: .68 },
  side: { experimental_backgroundImage: `linear-gradient(90deg, ${colors.surface} 42%, ${colors.surface}00 82%)` },
  fade: { experimental_backgroundImage: `linear-gradient(180deg, ${colors.surface}, ${colors.surface}00 20%, ${colors.surface}00 50%, ${colors.background} 100%)` },
  brand: { flexDirection: 'row', alignItems: 'center', minHeight: 44, marginVertical: -7, gap: 11 },
  word: { fontFamily: 'InstrumentSans_700Bold', fontSize: 23, letterSpacing: -.92, color: colors.text, flex: 1 },
  title: { fontFamily: strong, lineHeight: 40, letterSpacing: -1.65, color: colors.text, includeFontPadding: false },
  primary: { backgroundColor: colors.accent, borderRadius: 14, minHeight: 54, justifyContent: 'center', alignItems: 'center' },
  primaryText: { color: colors.onPrimary, fontFamily: strong, fontSize: 17, letterSpacing: -.29 },
  dim: { opacity: .65 },
})
