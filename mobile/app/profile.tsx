import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, BackHandler, Keyboard, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native'
import Constants from 'expo-constants'
import * as Updates from 'expo-updates'
import { useFocusEffect, useRouter } from 'expo-router'
import { HeaderScreen } from '../src/HeaderScreen'
import { Icon } from '../src/icons'
import BottomNavigation, { type NavigationExit } from '../src/BottomNavigation'
import { deleteAccountOnServer, logout, readFirstWorkoutAt, readProfile, readProgressRecords, readRecentWorkouts, saveProfile } from '../src/firebase'
import { BottomSheet } from '../src/BottomSheet'
import { markAccountDeleted, ownsJournalKey } from '../src/accountData'
import { removeAccountJournals } from '../src/fileSessionJournal'
import { removeCoachKey } from '../src/coachNative'
import { FEEDBACK_EMAIL, feedbackMailto } from '../../src/shared/feedbackMail'
import { getAuthErrorMessage } from '../../src/shared/authErrors'
import { pluralize } from '../../src/lib/pluralize'
import { trainingSinceLabel } from '../../src/shared/workoutDisplay'
import { ProfileController, profileGoals, type ProfileState } from '../src/profile'
import { useActiveRuntime, useAuthRuntime } from '../src/runtime'
import { colors, primaryGradient, fieldColors } from '../src/theme'
import { showDialog } from '../src/dialog'

const STATS_WORKOUTS = 50
const PRIVACY_URL = 'https://getshear.vercel.app/privacy'
// EXPO_PUBLIC_COMMIT is inlined into the bundle at build or update time; the runtime version leads to the native-* tag of the build.
const runtimeLabel = Updates.runtimeVersion?.slice(0, 7) || (Constants.expoConfig?.extra?.firebaseBackend === 'emulator' ? 'Demo runtime' : '?')
const APP_VERSION = `${Constants.expoConfig?.version ?? '?'} · ${process.env.EXPO_PUBLIC_COMMIT ?? 'dev'} · ${runtimeLabel}`

function feedbackUrl(): string {
  const model = (Platform.constants as { Model?: string }).Model
  return feedbackMailto({
    platform: 'Android', system: `Android ${Platform.Version}${model ? ` · ${model}` : ''}`,
    version: APP_VERSION, date: new Date(),
  })
}

export default function ProfileScreen() {
  const { user } = useAuthRuntime()
  if (!user) return null
  return <Profile key={user.uid} uid={user.uid} email={user.email} />
}

function Profile({ uid, email }: { uid: string; email: string | null }) {
  const router = useRouter()
  const active = useActiveRuntime()
  const runtime = useRef(active)
  runtime.current = active
  const [state, setState] = useState<ProfileState | null>(null)
  const [controller] = useState(() => new ProfileController(uid, { read: readProfile, write: saveProfile,
    applyUnits: (owner, units) => runtime.current.refreshUnits(owner, units) }, setState))
  const [signingOut, setSigningOut] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const focused = useRef(false)
  const exiting = useRef(false)
  const [account, setAccount] = useState(false)
  const [editing, setEditing] = useState(false)
  const [destination, setDestination] = useState<(() => void) | null>(null)
  const { width, height } = useWindowDimensions()
  const short = height < 680
  const compact = height < 762
  const row = { minHeight: short ? 44 : compact ? 47 : Math.min(57, height * .0665) }
  const identity = { paddingTop: short ? 5 : Math.min(20, height * .021), paddingBottom: short ? 18 : Math.min(36, height * .038) }
  const scroll = useRef<ScrollView>(null)
  useEffect(() => () => controller.dispose(), [controller])
  const leave = useCallback<NavigationExit>(proceed => {
    if (!focused.current || exiting.current || controller.state.busy) return
    const go = () => {
      if (!focused.current || exiting.current || !controller.canLeave) return
      exiting.current = true
      Keyboard.dismiss()
      void Promise.resolve(proceed()).then(result => { if (result === false) exiting.current = false })
    }
    if (controller.canLeave) go()
    else setDestination(() => go)
  }, [controller])
  const back = useCallback(() => leave(() => router.canGoBack() ? router.back() : router.replace('/dashboard')), [leave, router])
  useFocusEffect(useCallback(() => {
    focused.current = true
    exiting.current = false
    void controller.load()
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true })
    return () => { focused.current = false; controller.suspendRead(); subscription.remove() }
  }, [back, controller]))
  const signOut = async () => {
    if (signingOut) return false
    setSigningOut(true)
    try {
      await logout()
      router.replace('/')
      return true
    } catch {
      showDialog('Could not sign out', 'Check your connection and try again.')
      setSigningOut(false)
      return false
    }
  }
  const [stats, setStats] = useState<{ workouts: number; records: number } | null>(null)
  const [firstWorkoutAt, setFirstWorkoutAt] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    void Promise.all([readRecentWorkouts(uid, STATS_WORKOUTS), readProgressRecords(uid)]).then(([workouts, records]) => {
      if (!live || workouts.fromCache || records.fromCache) return
      setStats({ workouts: workouts.data.length, records: records.data.records.length })
    }).catch(() => undefined)
    readFirstWorkoutAt(uid).then((at) => { if (live) setFirstWorkoutAt(at) }).catch(() => undefined)
    return () => { live = false }
  }, [uid])
  const current = state ?? controller.state
  const input = current.input
  const locked = current.status !== 'ready' || current.busy || current.pending
  const note = current.message || current.nameError
  const summary = [
    current.baseline && trainingSinceLabel(current.baseline.createdAt, firstWorkoutAt, true),
    stats && `${stats.workouts >= STATS_WORKOUTS ? '50+' : stats.workouts} ${pluralize(stats.workouts, 'workout', 'workouts')}`,
    stats && `${stats.records} ${pluralize(stats.records, 'record', 'records')}`,
  ].filter(Boolean).join(' · ')
  const check = current.pending && !current.busy
  const saveLabel = current.busy ? 'Saving…' : check ? 'Check save outcome' : 'Save changes'
  const changeTab = (next: boolean) => {
    if (next === account) return
    scroll.current?.scrollTo({ y: 0, animated: false })
    setAccount(next)
  }
  return <HeaderScreen barColor={colors.background}>
    <View style={[styles.bar, { minHeight: short ? 55 : 64 }]}>
      <View style={styles.side}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back} style={styles.back}>
          <Icon name="chevron-left" size={24} color={colors.text} />
        </Pressable>
      </View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {['Profile', 'Account'].map((tab, index) => {
          const selected = account === (index === 1)
          return <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => changeTab(index === 1)} style={styles.tab}>
            <Text style={[styles.tabText, selected && styles.selected]}>{tab}</Text>
            {selected && <View style={styles.underline} />}
          </Pressable>
        })}
      </View>
      <View style={styles.side}>
        {(controller.dirty || current.pending) && <Pressable accessibilityRole="button" accessibilityLabel={saveLabel}
          accessibilityState={{ disabled: !controller.canSave, busy: current.busy }} disabled={!controller.canSave}
          onPress={() => void controller.save()} style={styles.tab}>
          <Text style={[styles.tabText, styles.selected]}>{current.busy ? 'Saving…' : check ? 'Check' : 'Save'}</Text>
        </Pressable>}
      </View>
    </View>
    {!destination && note && <Text accessibilityLiveRegion="polite" style={[styles.notice, note !== 'Profile saved' && styles.error]}>{note}</Text>}
    {current.status !== 'ready' && current.status !== 'loading' && <View style={styles.recovery}>
      {current.status === 'missing' && <Text accessibilityRole="alert" style={styles.error}>Profile setup is missing. Retry or return to Train.</Text>}
      <Pressable accessibilityRole="button" onPress={() => void controller.load(true)} style={styles.tab}><Text style={styles.selected}>Retry</Text></Pressable>
    </View>}
    <ScrollView ref={scroll} contentContainerStyle={[styles.page, { paddingHorizontal: width <= 368 ? 17 : 20 }]}>
      {account ? <>
        <View style={identity}>
          <Text style={styles.meta}>Signed in as</Text>
          <Text selectable accessibilityRole="header" style={styles.email}>{email}</Text>
        </View>
        <Text style={styles.label}>Workout history</Text>
        <Text style={[styles.meta, { marginTop: 10 }]}>Import and export your training history on the web.</Text>
        <View style={{ marginVertical: short ? 16 : Math.min(36, height * .038) }}>
          <Text style={[styles.label, styles.gap]}>Help &amp; privacy</Text>
          <Pressable accessibilityRole="link" accessibilityLabel="Send feedback" onPress={() => void Linking.openURL(feedbackUrl()).catch(() => undefined)} style={[styles.row, styles.feedback]}>
            <View><Text style={styles.text}>Send feedback</Text><Text selectable style={styles.address}>{FEEDBACK_EMAIL}</Text></View>
            <Icon name="arrow-up-right" size={18} />
          </Pressable>
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(PRIVACY_URL).catch(() => undefined)} style={[styles.row, row]}>
            <Text style={styles.text}>Privacy policy</Text><Icon name="arrow-up-right" size={18} />
          </Pressable>
        </View>
        <Pressable accessibilityRole="button" disabled={signingOut} onPress={() => leave(signOut)} style={[styles.row, row]}>
          <Text style={styles.text}>Sign out</Text><Icon name="log-out" size={18} />
        </Pressable>
        <Pressable accessibilityRole="button" disabled={signingOut} onPress={() => leave(() => setDeleting(true))} style={[row, styles.remove]}>
          <Text style={styles.meta}>Delete account</Text>
        </Pressable>
        <Text selectable style={styles.version}>{APP_VERSION}</Text>
      </> : current.status === 'loading' ? <ActivityIndicator color={colors.accentText} style={styles.recovery} /> : input && <>
        <View style={identity}>
          <Pressable accessibilityRole="button" accessibilityLabel="Edit name" disabled={locked} onPress={() => setEditing(true)} style={styles.name}>
            <Text numberOfLines={1} style={[styles.title, compact && { fontSize: 30 }]}>{input.displayName}</Text>
            <Icon name="pencil" size={17} color={colors.secondary} />
          </Pressable>
          <Text style={[styles.meta, { marginTop: short ? 1 : 5, fontSize: width <= 368 ? 14 : 15 }]}>{summary}</Text>
        </View>
        <Text style={[styles.label, styles.gap]}>Primary goal</Text>
        {profileGoals.map(goal => {
          const selected = input.primaryGoal === goal.value
          return <Pressable key={goal.value} accessibilityRole="button" accessibilityState={{ selected, disabled: locked }}
            disabled={locked} onPress={() => controller.change({ primaryGoal: goal.value })} style={[styles.row, row]}>
            <Text style={[styles.text, selected && styles.selected]}>{goal.label}</Text>
            {selected && <Icon name="check" size={21} color={colors.textStrong} />}
          </Pressable>
        })}
        <View style={{ marginVertical: short ? 16 : compact ? 22 : Math.min(42, height * .044) }}>
          <View style={styles.between}>
            <Text style={styles.label}>Workouts per week</Text>
            {input.weeklyGoal > 7 && <Text style={styles.text}>{input.weeklyGoal}</Text>}
          </View>
          <View style={[styles.numbers, { marginTop: short ? 2 : compact ? 5 : 10 }]}>
            {[1,2,3,4,5,6,7].map(n => {
              const selected = input.weeklyGoal === n
              return <Pressable key={n} accessibilityRole="button" accessibilityState={{ selected, disabled: locked }}
                disabled={locked} onPress={() => controller.change({ weeklyGoal: n })} style={[styles.number, { height: compact ? 45 : 52 }]}>
                <Text style={[styles.digit, selected && styles.selected, selected && { fontSize: 27 }]}>{n}</Text>
                {selected && <View style={styles.seam} />}
              </Pressable>
            })}
          </View>
        </View>
        <View style={styles.between}>
          <Text style={styles.text}>Weight units</Text>
          <View style={styles.toggle}>
            {(['kg', 'lbs'] as const).map(units => <Pressable key={units} accessibilityRole="button" disabled={locked}
              accessibilityState={{ selected: input.units === units, disabled: locked }} onPress={() => controller.change({ units })} style={styles.unit}>
              {input.units === units && <View style={styles.thumb} />}
              <Text style={[styles.tabText, input.units === units && styles.selected]}>{units}</Text>
            </Pressable>)}
          </View>
        </View>
      </>}
    </ScrollView>
    {editing && input && <NameSheet initial={input.displayName} onDone={displayName => controller.change({ displayName })} onClose={() => setEditing(false)} />}
    {destination && <BottomSheet title="Save changes?" onClose={() => setDestination(null)}>
      {close => <View style={styles.choices}>
        {note && note !== 'Profile saved' && <Text accessibilityRole="alert" style={styles.error}>{note}</Text>}
        <Pressable accessibilityRole="button" disabled={!controller.canSave} style={styles.save} onPress={async () => {
          await controller.save()
          if (controller.canLeave) close(destination)
        }}><Text style={styles.saveText}>{current.busy ? 'Saving…' : check ? saveLabel : 'Save and continue'}</Text></Pressable>
        {!current.pending && <Pressable accessibilityRole="button" style={styles.tab} onPress={() => { controller.discard(); close(destination) }}>
          <Text style={styles.text}>Discard changes</Text>
        </Pressable>}
        <Pressable accessibilityRole="button" style={styles.tab} onPress={() => close()}><Text style={styles.text}>Keep editing</Text></Pressable>
      </View>}
    </BottomSheet>}
    <BottomNavigation onRequestExit={leave} />
    {deleting && <BottomSheet title="Delete account" onClose={() => { exiting.current = false; setDeleting(false) }}>
      {(close) => <DeleteAccount uid={uid} working={active.state.status === 'ready'} close={close} onDeleted={() => router.replace('/')} />}
    </BottomSheet>}
  </HeaderScreen>
}

function NameSheet({ initial, onDone, onClose }: { initial: string; onDone: (name: string) => void; onClose: () => void }) {
  const input = useRef<TextInput>(null)
  const [name, setName] = useState(initial)
  const [invalid, setInvalid] = useState(false)
  function focusName() {
    if (!input.current || input.current.isFocused()) return
    input.current.focus()
    // Android's selectTextOnFocus selects again on the next layout, including the first typed characters.
    input.current.setSelection(0, initial.length)
  }
  return <BottomSheet title="Your name" onOpened={focusName} onClose={onClose}>
    {close => {
      const submit = () => {
        if (!name.trim()) { setInvalid(true); return }
        onDone(name.trim())
        close()
      }
      return <View style={styles.choices}>
        <TextInput ref={input} accessibilityLabel="Name" {...fieldColors} maxLength={80}
          autoComplete="name" returnKeyType="done" onSubmitEditing={submit} value={name}
          onChangeText={value => { setName(value); setInvalid(false) }} style={styles.input} />
        {invalid && <Text accessibilityRole="alert" style={styles.error}>Enter your name</Text>}
        <Pressable accessibilityRole="button" onPress={submit} style={styles.save}><Text style={styles.saveText}>Done</Text></Pressable>
      </View>
    }}
  </BottomSheet>
}

// Password again, then the server deletes everything; the device forgets the account's journals and Coach key.
function DeleteAccount({ uid, working, close, onDeleted }: { uid: string; working: boolean; close: (after?: () => void) => void; onDeleted: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (busy) return
    if (working) { setError('Finish or discard your workout first.'); return }
    if (!password) { setError('Enter your password.'); return }
    setBusy(true)
    setError('')
    try {
      await deleteAccountOnServer(uid, password)
      await removeAccountJournals((key) => ownsJournalKey(key, uid), uid).catch(() => undefined)
      await removeCoachKey(uid).catch(() => undefined)
      markAccountDeleted()
      await logout().catch(() => undefined)
      close(onDeleted)
    } catch (cause) {
      const code = typeof cause === 'object' && cause && 'code' in cause ? String(cause.code) : ''
      setError(code === 'auth/network-request-failed' ? 'Connect to the internet to delete your account.'
        : code === 'auth/wrong-password' || code === 'auth/invalid-credential' ? 'Wrong password.'
        : code.startsWith('auth/') ? getAuthErrorMessage(cause, 'login')
        : cause instanceof Error && cause.message ? cause.message : 'Could not delete your account. Try again.')
      setBusy(false)
    }
  }
  return <View style={styles.deleteSheet}>
    <Text style={styles.deleteCopy}>This deletes your account, profile, plans, workouts, records and check-ins at once. It cannot be undone.</Text>
    <Text style={styles.label}>Password</Text>
    <TextInput accessibilityLabel="Password" autoCapitalize="none" autoComplete="current-password" secureTextEntry editable={!busy}
      {...fieldColors} value={password} onChangeText={(value) => { setPassword(value); setError('') }} style={styles.input} />
    {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    <Text style={styles.deleteCopy}>Forgot your password? Sign out and use “Forgot password?” on the sign-in screen.</Text>
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={() => void submit()} style={[styles.save, busy && styles.disabled]}>
      <Text style={styles.saveText}>{busy ? 'Deleting…' : 'Delete account'}</Text>
    </Pressable>
  </View>
}

const medium = 'InstrumentSans_500Medium'
const semibold = 'InstrumentSans_600SemiBold'
const regular = 'InstrumentSans_400Regular'
const styles = StyleSheet.create({
  bar: { paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center' },
  side: { width: 68 },
  back: { height: 44, width: 44, alignItems: 'center', justifyContent: 'center' },
  tabs: { flexDirection: 'row', justifyContent: 'center', flex: 1, gap: 25 },
  tab: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  tabText: { color: colors.secondary, fontSize: 16, fontFamily: medium, letterSpacing: -.4 },
  selected: { color: colors.textStrong, fontFamily: semibold },
  underline: { position: 'absolute', bottom: 2, width: 18, height: 2, backgroundColor: colors.accent },
  page: { paddingBottom: 24, width: '100%', maxWidth: 580, alignSelf: 'center' },
  name: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingRight: 4 },
  title: { color: colors.text, fontSize: 34, letterSpacing: -1.6, fontFamily: semibold, flexShrink: 1, includeFontPadding: false },
  meta: { color: colors.secondary, fontFamily: regular, fontSize: 15, lineHeight: 22, letterSpacing: -.18 },
  label: { color: colors.secondary, fontSize: 15, lineHeight: 22, letterSpacing: -.18, fontFamily: medium },
  gap: { marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderColor: colors.line },
  text: { color: colors.text, fontSize: 17, fontFamily: medium, letterSpacing: -.34 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  numbers: { flexDirection: 'row', marginHorizontal: -8 },
  number: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  digit: { color: colors.secondary, fontSize: 19, fontFamily: medium, includeFontPadding: false },
  seam: { position: 'absolute', bottom: -1, height: 2, width: 25, backgroundColor: colors.seam },
  toggle: { flexDirection: 'row', paddingHorizontal: 3, borderRadius: 13, backgroundColor: colors.backgroundDeep, gap: 1, borderBottomWidth: 1, borderColor: colors.line },
  unit: { minHeight: 44, minWidth: 61, alignItems: 'center', justifyContent: 'center' },
  thumb: { position: 'absolute', inset: 0, marginVertical: 3, borderRadius: 10, borderTopWidth: 1, borderColor: colors.lineStrong,
    backgroundColor: colors.surfaceHigh, experimental_backgroundImage: `linear-gradient(180deg, ${colors.choiceSelected}, ${colors.surfaceHigh})` },
  email: { marginTop: 8, fontFamily: semibold, color: colors.textStrong, fontSize: 24, lineHeight: 31, letterSpacing: -.77 },
  feedback: { paddingVertical: 11 },
  address: { marginTop: 3, color: colors.secondary, fontSize: 14, fontFamily: regular },
  remove: { justifyContent: 'center' },
  version: { color: colors.muted, fontFamily: regular, fontSize: 13, marginTop: 17 },
  choices: { gap: 12, paddingBottom: 8 },
  input: { minHeight: 52, borderColor: colors.lineStrong, borderWidth: 1, borderRadius: 11, color: colors.text, fontFamily: regular, fontSize: 18, paddingHorizontal: 14 },
  save: { minHeight: 51, alignItems: 'center', justifyContent: 'center', borderRadius: 11, backgroundColor: colors.primaryEnd, experimental_backgroundImage: primaryGradient },
  saveText: { color: colors.onPrimary, fontFamily: semibold, fontSize: 16 },
  disabled: { opacity: 0.55 },
  deleteSheet: { gap: 10, paddingBottom: 8 },
  deleteCopy: { color: colors.muted, fontFamily: regular, fontSize: 14, lineHeight: 20 },
  recovery: { marginHorizontal: 20, marginVertical: 12 },
  notice: { color: colors.text, fontFamily: medium, textAlign: 'center', marginHorizontal: 20, paddingVertical: 6 },
  error: { color: colors.warning, fontFamily: medium, fontSize: 14, lineHeight: 20 },
})
