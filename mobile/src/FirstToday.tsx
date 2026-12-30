import fullLight from '../../src/assets/today/full.webp'
import { type ReactNode, useState } from 'react'
import { Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { starterPlanInput } from '../../src/shared/planImport'
import { BottomSheet } from './BottomSheet'
import { Icon } from './icons'
import { colors } from './theme'
import { TodayList } from './TrainList'
import { FlatTabs } from './TrainSubNav'
import type { useStarterPlan } from './useStarterPlan'

const starter = starterPlanInput()

export function StarterPreview({ action, onClose }: { action: ReturnType<typeof useStarterPlan>; onClose: () => void }) {
  const [day, select] = useState('0')
  return <BottomSheet title={starter.name} onClose={onClose}>{() => <View style={{ gap: 16 }}>
    <FlatTabs label="Starter days" items={starter.days.map((item, index) => [String(index), item.name])} current={day} onPress={select} />
    <TodayList exercises={starter.days[Number(day)]!.exercises} today={null} units="kg" weightOf={() => 0} />
    <Text style={styles.copy}>Choose your weights as you train.</Text>
    {action.error && <Text accessibilityRole="alert" style={styles.copy}>{action.error}</Text>}
    <Pressable accessibilityRole="button" disabled={action.saving} onPress={() => void action.create()} style={styles.primary}>
      <Text style={styles.label}>{action.saving ? 'Adding…' : 'Use this plan'}</Text>
    </Pressable>
  </View>}</BottomSheet>
}

type PlanRoutes = { onPaste: () => void; onStarter: () => void; onBuild: () => void }

export function FirstPlan({ onPaste, onStarter, onBuild, ...screen }: PlanRoutes & ({ name: string; result?: ReactNode } | { onCoach: () => void })) {
  const today = 'name' in screen
  const finished = today && !!screen.result
  const title = today ? (screen.name ? `Hi, ${screen.name}` : 'Hi') : 'Your first plan'
  return <View>
    {today && screen.result ? screen.result : <View style={styles.hero}>
      <Image source={fullLight} fadeDuration={0} resizeMode="stretch" style={styles.light} />
      <View style={[StyleSheet.absoluteFill, styles.fade]} />
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {today && <Text style={[styles.copy, { fontSize: 16, color: colors.secondary }]}>How do you want to start?</Text>}
    </View>}
    {today && !finished && <>
      <Text style={[styles.heading, { fontSize: 21, marginBottom: 6 }]}>Use your own plan</Text>
      <Text style={styles.copy}>From notes, a spreadsheet or another app.</Text>
    </>}
    {finished ? <PlanRoute title="Paste a plan" onPress={onPaste} /> : <Pressable accessibilityRole="button" onPress={onPaste} style={[styles.primary, { marginTop: 18, marginBottom: 44 }]}>
      <Text style={styles.label}>Paste a plan</Text>
    </Pressable>}
    <PlanRoute title="Try a starter plan" detail={`${starter.name} · ${starter.days.length} days`} onPress={onStarter} />
    <PlanRoute title="Build a plan" detail={today ? 'Choose your own exercises' : undefined} onPress={onBuild} />
    {!today && <PlanRoute title="Build with Coach" onPress={screen.onCoach} />}
  </View>
}

function PlanRoute({ title, detail, onPress }: { title: string; detail?: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" style={styles.row} onPress={onPress}>
    <View style={{ gap: 6, flex: 1 }}>
      <Text style={styles.heading}>{title}</Text>
      {detail && <Text style={styles.copy}>{detail}</Text>}
    </View>
    <Icon name="chevron-right" size={18} />
  </Pressable>
}

const styles = StyleSheet.create({
  hero: { minHeight: 220, marginHorizontal: -20, paddingHorizontal: 20, paddingBottom: 20, gap: 8, justifyContent: 'center', overflow: 'hidden', backgroundColor: colors.surface },
  light: { position: 'absolute', top: 0, left: 0, width: '126%', height: '100%' },
  fade: { experimental_backgroundImage: `linear-gradient(180deg, transparent 55%, ${colors.background} 100%)` },
  copy: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15 },
  title: { color: colors.text, fontFamily: 'InstrumentSans_700Bold', fontSize: 37, letterSpacing: -1.9 },
  heading: { color: colors.text, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 19, letterSpacing: -0.5 },
  primary: { backgroundColor: colors.accent, minHeight: 54, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: 'InstrumentSans_600SemiBold', fontSize: 17, color: colors.onPrimary },
  row: { minHeight: 85, flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
})
