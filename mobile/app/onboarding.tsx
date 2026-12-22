import { EntryScreen, EntryButton, entry } from '../src/EntryScreen'
import { TrainingPreferences } from '../src/TrainingPreferences'
import { useRouter } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { createProfile, logout } from '../src/firebase'
import { ProfileDataError, type ProfileFields } from '../src/profile'
import { useActiveRuntime, useAuthRuntime } from '../src/runtime'
import { colors, fieldColors } from '../src/theme'
import { revealApp } from '../src/splash'

const SAVE_LIMIT_MS = 15_000

// Reached only by `replace`, so it is the root of the stack and Back closes the app instead of looping to Train.
export default function OnboardingScreen() {
  const { user } = useAuthRuntime()
  const active = useActiveRuntime()
  const router = useRouter()
  const [focused, setFocused] = useState(false)
  useEffect(revealApp, [])
  const [input, setInput] = useState<ProfileFields>({ displayName: '', primaryGoal: 'hypertrophy', weeklyGoal: 3, units: 'kg' })
  const [nameError, setNameError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)

  const save = async () => {
    if (!user || saving) return
    if (!input.displayName.trim()) { setNameError('Enter your name'); return }
    setNameError('')
    setSaveError('')
    setSaving(true)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      // Creating only a missing profile makes a retry after a timeout safe.
      const units = await Promise.race([
        createProfile(user.uid, input),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), SAVE_LIMIT_MS) }),
      ])
      // The workout runtime read units at sign-in, before there was a profile.
      void active.refreshUnits(user.uid, units).catch(() => undefined)
      router.replace('/dashboard')
    } catch (cause) {
      if (cause instanceof ProfileDataError) setNameError(cause.message)
      else setSaveError('Could not save your profile. Try again.')
    } finally {
      clearTimeout(timer)
      setSaving(false)
    }
  }

  return <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
    <StatusBar style="light" />
    <EntryScreen title="Your profile" action={
      <Pressable accessibilityRole="button" disabled={saving} onPress={() => void logout().catch(() => setSaveError('Could not sign out. Try again.'))} style={entry.tap}>
        <Text style={entry.hint}>Sign out</Text>
      </Pressable>
    }>
      <Text style={entry.label}>Your name</Text>
      <View style={[entry.field, focused && entry.focus]}>
        <TextInput accessibilityLabel="Your name" autoComplete="name" editable={!saving} placeholder="First name or nickname"
          placeholderTextColor={colors.muted} {...fieldColors} value={input.displayName} maxLength={80}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onChangeText={displayName => { setInput(current => ({ ...current, displayName })); if (nameError) setNameError('') }}
          style={entry.input} />
      </View>
      {nameError ? <Text accessibilityLiveRegion="polite" style={entry.error}>{nameError}</Text> : null}
      <TrainingPreferences setup input={input} locked={saving} onChange={patch => setInput(current => ({ ...current, ...patch }))} />
      <Text style={[entry.hint, styles.hint]}>You can change these settings anytime.</Text>
      {saveError ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={entry.error}>{saveError}</Text> : null}
      <View style={styles.submit}>
        <EntryButton label={saving ? 'Saving…' : 'Continue'} busy={saving} onPress={save} />
      </View>
    </EntryScreen>
  </SafeAreaView>
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  hint: { marginTop: 24 },
  submit: { marginTop: 'auto', paddingTop: 25 },
})
