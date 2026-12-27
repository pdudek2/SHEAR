import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react'
import { Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { KeyboardLift } from './KeyboardLift'
import { Icon } from './icons'
import { createSessionRevision, readExerciseMetadata, readUnits } from './firebase'
import { planEditorJournal } from './filePlanEditorJournal'
import { importedPlanDraft, type PlanDraft } from './planEditor'
import { useSessionRead } from './useSessionRead'
import { colors, primaryGradient, fieldColors } from './theme'
import { EXAMPLE_PLAN_TEXT } from '../../src/shared/examplePlan'
import { importPlanText, previewPlanText } from '../../src/shared/planImport'

const EXAMPLE = 'Example:\nUpper\nBench press 4x8 60 kg\nPull-up 3x8\n\nLower\nSquat 3x5 @80'

export function PastePlanSheet({ uid, onClose, returnTo, original, onReview }: { original?: string; onReview?: (updated: PlanDraft) => void; uid: string; onClose: () => void; returnTo?: 'dashboard' }) {
  const editor = returnTo ? { pathname: '/templates/new' as const, params: { returnTo } } : '/templates/new' as const
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const submitted = useRef(false)
  const [text, setText] = useState(original ?? '')
  const [error, setError] = useState<string | null>(null)
  const [emptyMessage, setEmptyMessage] = useState('')
  const [collision, setCollision] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => readExerciseMetadata(uid), [uid])
  const catalog = useSessionRead(uid, load, true)
  // Own exercises match before the catalogue, so wait for them unless they failed to load.
  const loading = catalog.state.status === 'loading'

  const deferred = useDeferredValue(text)
  const preview = useMemo(() => deferred.trim() ? importPlanText(deferred) : null, [deferred])
  const close = (after?: () => void) => { Keyboard.dismiss(); onClose(); after?.() }
  const goBack = () => { if (!submitted.current) close() }

  async function proceed() {
    if (submitted.current) return
    if (original === text && onReview) { close(); return }
    const own = catalog.state.status === 'ready'
      ? catalog.state.data.map((exercise) => ({ exerciseId: exercise.id, exerciseSource: 'user' as const, name: exercise.name, muscles: exercise.muscles }))
      : []
    submitted.current = true
    setBusy(true); setError(null); setEmptyMessage(''); setCollision(false)
    try {
      const units = await readUnits(uid)
      const { plan: pasted, hint } = previewPlanText(text, own, units)
      if (!pasted) {
        setEmptyMessage(hint ?? 'No exercises found. Write one exercise per line, like “Bench press 4x8 60 kg”, or build the plan by hand.')
        return
      }
      const draft = { ...importedPlanDraft(pasted, units, createSessionRevision), pastedText: text }
      if (onReview) { close(() => onReview(draft)); return }
      if (!await planEditorJournal.installIfEmpty(uid, draft, createSessionRevision())) { setCollision(true); return }
      close(() => router.push(editor))
    } catch {
      setError('Could not open the plan editor. Your text is still here; try again.')
    } finally { submitted.current = false; setBusy(false) }
  }

  return <Modal visible statusBarTranslucent navigationBarTranslucent onRequestClose={goBack}>
    <View style={[styles.screen, { paddingTop: insets.top }]}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Pressable accessibilityRole="button" disabled={busy} onPress={goBack} style={styles.back}>
        <Icon name="chevron-left" color={colors.text} size={20} /><Text style={styles.linkText}>{original ? 'Review' : returnTo ? 'Today' : 'Plans'}</Text>
      </Pressable>
      <Text accessibilityRole="header" style={styles.heading}>Paste a plan</Text>
      <Text style={styles.help}>Copy your routine from notes, a spreadsheet or a message.</Text>
      <View style={styles.bar}>
        <Text style={styles.caption}>Plan text</Text>
        {(!text.trim() || text === EXAMPLE_PLAN_TEXT) && <Pressable accessibilityRole="button" disabled={busy} onPress={() => setText(EXAMPLE_PLAN_TEXT)} style={styles.link}><Text style={styles.linkText}>Use example</Text></Pressable>}
      </View>
    {original && text !== original && <Text style={styles.help}>Reviewing changed text replaces the edits in this draft.</Text>}
    {catalog.state.status === 'error' && <Pressable accessibilityRole="button" onPress={catalog.retry} style={styles.link}><Text style={styles.linkText}>Your exercises could not load. Retry</Text></Pressable>}
    <TextInput accessibilityLabel="Plan text" multiline editable={!busy} value={text} maxLength={20000} onChangeText={(value) => { setText(value); setError(null); setEmptyMessage('') }}
      placeholder={EXAMPLE} placeholderTextColor={colors.mutedSoft} {...fieldColors} textAlignVertical="top" style={styles.field} />
    {preview && <Text style={styles.summary}>{preview.days.length} {preview.days.length === 1 ? 'day' : 'days'} · {preview.days.reduce((n, d) => n + d.rows.length, 0)} exercises</Text>}
    {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {!!emptyMessage && <View accessibilityRole="alert">
      <Text style={styles.error}>{emptyMessage}</Text>
      {!original && <Pressable accessibilityRole="button" onPress={() => close(() => router.push(editor))} style={styles.link}><Text style={styles.linkText}>Build it by hand</Text></Pressable>}
    </View>}
    {collision && <View style={styles.collision}>
      <Text style={styles.help}>A new plan draft is already on this device. Finish or discard it before pasting another plan.</Text>
      <Pressable accessibilityRole="button" onPress={() => close(() => router.push(editor))} style={styles.link}><Text style={styles.linkText}>Open the draft</Text></Pressable>
    </View>}
    </ScrollView>
    <KeyboardLift rest={insets.bottom + 14} gap={10}>
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !text.trim() || loading || busy }} disabled={!text.trim() || loading || busy}
      onPress={() => void proceed()} style={[styles.continue, (!text.trim() || loading || busy) && styles.disabled]}>
      <Text style={styles.continueText}>{loading ? 'Loading your exercises…' : busy ? 'Opening…' : 'Review plan'}</Text>
    </Pressable>
    </KeyboardLift>
    </View>
  </Modal>
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 20 },
  content: { flexGrow: 1 },
  back: { flexDirection: 'row', gap: 8, minHeight: 64, alignItems: 'center', alignSelf: 'flex-start' },
  heading: { color: colors.text, fontSize: 37, letterSpacing: -1.9, fontFamily: 'InstrumentSans_700Bold', marginTop: 16, marginBottom: 8 },
  help: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 16, lineHeight: 24, marginBottom: 18 },
  bar: { flexDirection: 'row', minHeight: 48, alignItems: 'center', justifyContent: 'space-between' },
  caption: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 15 },
  summary: { color: colors.muted, fontFamily: 'InstrumentSans_400Regular', fontSize: 14, marginTop: 12 },
  field: { minHeight: 190, flexGrow: 1, borderRadius: 14, backgroundColor: colors.surfaceRaised, padding: 16, color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 16, lineHeight: 25 },
  error: { color: colors.warning, fontFamily: 'InstrumentSans_500Medium', fontSize: 13, lineHeight: 18, marginTop: 10 },
  collision: { marginTop: 12 },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }, linkText: { color: colors.text, fontFamily: 'InstrumentSans_500Medium', fontSize: 15 },
  continue: { minHeight: 54, marginTop: 16, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: colors.primaryEnd, experimental_backgroundImage: primaryGradient },
  continueText: { color: colors.onPrimary, fontFamily: 'InstrumentSans_600SemiBold', fontSize: 17 },
  disabled: { opacity: 0.55 },
})
