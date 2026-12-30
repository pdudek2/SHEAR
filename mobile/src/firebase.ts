import { clientHeaders } from './clientHeader'
import { STEP_SESSION_LIMIT, type StepSession } from '../../src/shared/workoutMoments'
import type { LaunchAttempt } from './launchJournal'
import { parseActivePlan, type ActivePlan } from '../../src/shared/activePlan'
import { activateCreatedPlan } from './activePlanStore'
import { ReplacementRejectedError } from './workoutLaunchController'
import { getApp, getApps, initializeApp, type FirebaseApp } from '@react-native-firebase/app'
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reload,
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from '@react-native-firebase/auth'
import {
  connectFirestoreEmulator,
  collection, getDocs, query, where, orderBy, limit, startAfter,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  runTransaction,
  setDoc,
  updateDoc,
  deleteField,
  type QuerySnapshot,
} from '@react-native-firebase/firestore'
import Constants from 'expo-constants'
import { createMissingProfile, parseProfile, updateExistingProfile, ProfileMissingError, ProfileNotSubmittedError, type ProfileFields } from './profile'
import { parseReadiness, ReadinessNotSubmittedError } from './readiness'
import { todayKey, type ReadinessEntry } from '../../src/shared/readiness'

import type { SubscribeToSession } from './activeSessionController'
import { parseSessionDocument, type ActiveWorkout, type Units, type ExerciseSource } from './session'
import { markLogged } from './startFacts'
import { forgetReads, parseExerciseHistory, type ExerciseMetadata, type ReadResult } from './scopedRead'
import type { SavedWorkout } from './history'
import { workoutReader } from './workoutRead'
import { PROGRESS_SESSION_LIMIT, progressSessionWindow, sessionBestSet, type ProgressRecordsResult, type ProgressSessionsResult } from '../../src/shared/progress'
import { parseHomeProfile, type HomeProfile } from './home'
import { parseCatalogueExercise } from './exerciseCatalogue'
import { NativeActiveSessionConflictError, updateExistingActiveSession } from './activeSessionTransaction'
import { claimAbsentSession, parseTemplate, type BestSet, type LaunchResult, type WorkoutTemplate } from './workoutLaunch'
import { templateFingerprint } from '../../src/shared/templateFingerprint'
import type { PlanSaveRequest } from './planEditor'
import { checkProgressRead, compareProgressRecords, parseProgressRecord, parseProgressSession, RECENT_PROGRESS_LIMIT, recentProgressRead } from './progressData'

const backend = Constants.expoConfig?.extra?.firebaseBackend
const emulatorHost = Constants.expoConfig?.extra?.firebaseEmulatorHost
export const apiBaseUrl: string = Constants.expoConfig?.extra?.apiBaseUrl ?? ''

async function initializeServices() {
  if (backend !== 'emulator' && backend !== 'production') {
    throw new Error('The Firebase backend was not configured at build time.')
  }
  if (backend === 'emulator' && typeof emulatorHost !== 'string') {
    throw new Error('The Firebase emulator host was not configured at build time.')
  }

  let firebaseApp: FirebaseApp
  if (backend === 'emulator') {
    firebaseApp = getApps().find((app) => app.name === 'ironlog-emulator') ?? await initializeApp({
      apiKey: 'demo-ironlog',
      appId: 'demo-ironlog-android',
      databaseURL: 'http://127.0.0.1',
      messagingSenderId: 'demo-ironlog',
      projectId: 'demo-ironlog',
      storageBucket: 'demo-ironlog.appspot.com',
    }, 'ironlog-emulator')
  } else {
    firebaseApp = getApp()
  }
  const auth = getAuth(firebaseApp)
  const firestore = getFirestore(firebaseApp)
  if (backend === 'emulator') {
    connectAuthEmulator(auth, `http://${emulatorHost}:9099`)
    connectFirestoreEmulator(firestore, emulatorHost, 8080)
  }
  return { auth, firestore }
}

let services: ReturnType<typeof initializeServices> | undefined
export function getServices() {
  return services ??= initializeServices()
}

export type AuthUser = User

export function isNativeActiveSessionConflict(error: unknown): boolean {
  return error instanceof NativeActiveSessionConflictError
}

export function isTransientFirestoreError(error: unknown): boolean {
  const code = typeof error === 'object' && error && 'code' in error ? String(error.code) : ''
  return ['unavailable', 'deadline-exceeded', 'aborted', 'internal', 'resource-exhausted']
    .some((value) => code.endsWith(value))
}

let revisionCounter = 0

export function createSessionRevision(): string {
  revisionCounter += 1
  return `native-${Date.now().toString(36)}-${revisionCounter.toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function observeAuth(
  onChange: (user: AuthUser | null) => void,
  onError: (error: unknown) => void,
): () => void {
  let active = true
  let unsubscribe: (() => void) | undefined
  void getServices().then(
    ({ auth }) => {
      if (active) unsubscribe = onAuthStateChanged(auth, onChange)
    },
    (error) => {
      if (active) onError(error)
    },
  )
  return () => {
    active = false
    unsubscribe?.()
  }
}

export async function login(email: string, password: string): Promise<void> {
  const { auth } = await getServices()
  await signInWithEmailAndPassword(auth, email.trim(), password)
}

export async function register(email: string, password: string): Promise<void> {
  const { auth } = await getServices()
  await createUserWithEmailAndPassword(auth, email.trim(), password)
}

// The same answer whether or not the account exists; projects without enumeration protection report an unknown email.
export async function sendPasswordReset(email: string): Promise<void> {
  const { auth } = await getServices()
  try {
    await sendPasswordResetEmail(auth, email.trim())
  } catch (cause) {
    if (typeof cause === 'object' && cause && 'code' in cause && cause.code === 'auth/user-not-found') return
    throw cause
  }
}

// Account deletion: the password again, a fresh token, then the server deletes the data and the Auth user.
// A retry after a lost response finds the user gone and counts as done.
export async function deleteAccountOnServer(uid: string, password: string): Promise<void> {
  const { auth } = await getServices()
  const user = auth.currentUser
  if (!user || user.uid !== uid || !user.email) throw Object.assign(new Error('The signed-in account changed.'), { code: 'auth/account-changed' })
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password))
    const token = await user.getIdToken(true)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 65_000)
    let response: Response
    try {
      response = await fetch(`${apiBaseUrl}/api/delete-account`, {
        method: 'POST', headers: { ...clientHeaders, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ deleteAccount: true }), signal: controller.signal,
      })
    } catch {
      throw new Error('Could not reach the server. Check your connection and try again.')
    } finally { clearTimeout(timeout) }
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null)
      const message = payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string' ? payload.error : 'Could not delete your account. Try again.'
      throw new Error(message)
    }
  } catch (cause) {
    // A lost response, or a retry after one, finds the account already gone.
    if (!await accountIsGone(user)) throw cause
  }
}

async function accountIsGone(user: User): Promise<boolean> {
  try {
    await reload(user)
    return false
  } catch (cause) {
    const code = typeof cause === 'object' && cause && 'code' in cause ? String(cause.code) : ''
    return code === 'auth/user-not-found' || code === 'auth/user-token-expired' || code === 'auth/user-disabled'
  }
}

export async function currentIdToken(uid: string): Promise<string> {
  const { auth } = await getServices()
  const user = auth.currentUser
  if (!user || user.uid !== uid) throw Object.assign(new Error('The signed-in account changed.'), { code: 'auth/account-changed' })
  return user.getIdToken()
}

export async function logout(): Promise<void> {
  const { auth } = await getServices()
  await signOut(auth)
}

export const subscribeToActiveSession: SubscribeToSession = (uid, onChange, onError) => {
  let active = true
  let unsubscribe: (() => void) | undefined
  void getServices().then(
    ({ firestore }) => {
      if (!active) return
      unsubscribe = onSnapshot(
        doc(firestore, 'activeSessions', uid),
        { includeMetadataChanges: true },
        (snapshot) => onChange({
          exists: snapshot.exists(),
          data: snapshot.exists() ? snapshot.data() : null,
          fromCache: snapshot.metadata.fromCache,
          hasPendingWrites: snapshot.metadata.hasPendingWrites,
        }),
        onError,
      )
    },
    (error) => {
      if (active) onError(error)
    },
  )
  return () => {
    active = false
    unsubscribe?.()
  }
}

export async function saveExistingActiveSession(
  uid: string,
  session: ActiveWorkout,
  expectedRevision: string | null,
  requestRevision: string,
): Promise<void> {
  const { firestore } = await getServices()
  const reference = doc(firestore, 'activeSessions', uid)
  const updatedAt = Date.now()
  await runTransaction(firestore, async (transaction) => {
    await updateExistingActiveSession({
      read: async () => {
        const snapshot = await transaction.get(reference)
        return { exists: snapshot.exists(), data: snapshot.exists() ? snapshot.data() : null }
      },
      update: (fields) => { transaction.update(reference, fields) },
    }, uid, session, expectedRevision, requestRevision, updatedAt)
  })
}

export async function readUnits(uid: string): Promise<Units> {
  const { firestore } = await getServices()
  const snapshot = await getDoc(doc(firestore, 'users', uid))
  if (!snapshot.exists()) return 'kg'
  const units = snapshot.data()?.units
  if (units !== 'kg' && units !== 'lbs') throw new Error('The profile has invalid units.')
  return units
}

export async function readProfile(uid: string, server = false) {
  const { auth, firestore } = await getServices()
  if (auth.currentUser?.uid !== uid) throw new ProfileNotSubmittedError('The signed-in account changed.')
  const reference = doc(firestore, 'users', uid)
  const snapshot = await (server ? getDocFromServer(reference) : getDoc(reference))
  if (auth.currentUser?.uid !== uid) throw new ProfileNotSubmittedError('The signed-in account changed.')
  return { data: snapshot.exists() ? parseProfile(uid, snapshot.data()) : null,
    fromCache: snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites }
}

export async function saveProfile(uid: string, input: ProfileFields): Promise<void> {
  const { auth, firestore } = await getServices()
  const reference = doc(firestore, 'users', uid)
  await runTransaction(firestore, async transaction => {
    if (auth.currentUser?.uid !== uid) throw new ProfileNotSubmittedError('The signed-in account changed.')
    await updateExistingProfile({
      read: async () => {
        const snapshot = await transaction.get(reference)
        if (auth.currentUser?.uid !== uid) throw new ProfileNotSubmittedError('The signed-in account changed.')
        return { exists: snapshot.exists(), data: snapshot.data() }
      },
      update: fields => { transaction.update(reference, fields) },
    }, uid, input)
  }, { maxAttempts: 1 })
}

// A preference, not session data: queued while offline and not awaited by the screen.
export async function saveActivePlan(uid: string, activePlan: ActivePlan | null): Promise<void> {
  const { auth, firestore } = await getServices()
  if (auth.currentUser?.uid !== uid) throw new Error('The signed-in account changed.')
  await updateDoc(doc(firestore, 'users', uid), { activePlan: activePlan ?? deleteField() })
}

export async function createProfile(uid: string, input: ProfileFields): Promise<Units> {
  const { auth, firestore } = await getServices()
  const reference = doc(firestore, 'users', uid)
  return runTransaction(firestore, async (transaction) => {
    if (auth.currentUser?.uid !== uid) throw new ProfileNotSubmittedError('The signed-in account changed.')
    return createMissingProfile({
      read: async () => {
        const snapshot = await transaction.get(reference)
        return { exists: snapshot.exists(), data: snapshot.data() }
      },
      create: (fields) => { transaction.set(reference, fields) },
    }, uid, input, Date.now())
  })
}

export async function readHomeProfile(uid: string): Promise<ReadResult<HomeProfile>> {
  const { firestore } = await getServices()
  const profile = await getDoc(doc(firestore, 'users', uid))
  if (!profile.exists()) throw profile.metadata.fromCache ? new Error('Could not confirm profile') : new ProfileMissingError()
  return { data: parseHomeProfile(uid, profile.data()), fromCache: profile.metadata.fromCache }
}

export async function readHome(uid: string): Promise<ReadResult<{ profile: HomeProfile; workouts: SavedWorkout[] }>> {
  const [profile, workouts] = await Promise.all([readHomeProfile(uid), readRecentWorkouts(uid, 50)])
  return { data: { profile: profile.data, workouts: workouts.data }, fromCache: profile.fromCache || workouts.fromCache }
}

async function readRecentWorkoutPage(uid: string, count: number) {
  const read = workoutReader(uid)
  const { firestore } = await getServices()
  const { docs, metadata } = await getDocs(query(collection(firestore, 'workouts'), where('userId', '==', uid), orderBy('startedAt', 'desc'), limit(count)))
  const data = docs.map(document => read(document.id, document.data(), metadata.fromCache)).filter(workout => workout !== null)
  return { data, rawCount: docs.length, metadata }
}

export async function readRecentWorkouts(uid: string, count: number): Promise<ReadResult<SavedWorkout[]>> {
  const { data, metadata } = await readRecentWorkoutPage(uid, count)
  return { data, fromCache: metadata.fromCache }
}

export async function readFirstWorkoutAt(uid: string, field: 'startedAt' | 'finishedAt' = 'startedAt'): Promise<number | null> {
  const read = workoutReader(uid)
  const { firestore } = await getServices()
  const snapshot = await getDocs(query(collection(firestore, 'workouts'), where('userId', '==', uid), orderBy('startedAt', 'asc'), limit(1)))
  if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) throw new Error('The first workout could not be confirmed.')
  const first = snapshot.docs[0]
  return first ? read(first.id, first.data(), false)?.[field] ?? null : null
}

export async function readReadiness(uid: string, date: string, server = false): Promise<ReadResult<ReadinessEntry | null>> {
  const { auth, firestore } = await getServices()
  if (auth.currentUser?.uid !== uid) throw new ReadinessNotSubmittedError('The signed-in account changed.')
  const reference = doc(firestore, 'readiness', `${uid}_${date}`)
  const snapshot = await (server ? getDocFromServer(reference) : getDoc(reference))
  if (auth.currentUser?.uid !== uid) throw new ReadinessNotSubmittedError('The signed-in account changed.')
  return { data: snapshot.exists() ? parseReadiness(uid, date, snapshot.data()) : null,
    fromCache: snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites }
}

export async function saveReadiness(entry: ReadinessEntry): Promise<void> {
  const fields = parseReadiness(entry.userId, entry.date, entry)
  const { auth, firestore } = await getServices()
  const reference = doc(firestore, 'readiness', `${fields.userId}_${fields.date}`)
  await runTransaction(firestore, async transaction => {
    if (auth.currentUser?.uid !== fields.userId) throw new ReadinessNotSubmittedError('The signed-in account changed.')
    const snapshot = await transaction.get(reference)
    if (auth.currentUser?.uid !== fields.userId) throw new ReadinessNotSubmittedError('The signed-in account changed.')
    if (snapshot.exists()) parseReadiness(fields.userId, fields.date, snapshot.data())
    transaction.set(reference, fields)
  }, { maxAttempts: 1 })
}

// One "Skip today" per day: the rules refuse a second write, which means it is already recorded.
export async function recordPlanSkip(uid: string, templateId: string, planDayId: string): Promise<void> {
  const { auth, firestore } = await getServices()
  if (auth.currentUser?.uid !== uid) throw new Error('The signed-in account changed.')
  const date = todayKey()
  try {
    await setDoc(doc(firestore, 'planSkips', `${uid}_${date}`), { userId: uid, date, templateId, planDayId, createdAt: Date.now() })
  } catch (error) {
    if (!String((error as { code?: unknown } | null)?.code ?? '').endsWith('permission-denied')) throw error
  }
}

export async function readTemplates(uid: string): Promise<ReadResult<WorkoutTemplate[]>> {
  const { firestore } = await getServices()
  const snapshot = await getDocs(query(collection(firestore, 'templates'), where('userId', '==', uid)))
  return {
    data: snapshot.docs.map((item) => parseTemplate(item.id, uid, item.data())).sort((a, b) => b.updatedAt - a.updatedAt),
    fromCache: snapshot.metadata.fromCache,
  }
}

export async function readTemplateFromServer(uid: string, id: string): Promise<WorkoutTemplate | null> {
  await currentIdToken(uid)
  const { firestore } = await getServices()
  const snapshot = await getDocFromServer(doc(firestore, 'templates', id))
  return snapshot.exists() ? parseTemplate(snapshot.id, uid, snapshot.data()) : null
}

export class PlanRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function savePlan(uid: string, request: PlanSaveRequest): Promise<WorkoutTemplate> {
  const token = await currentIdToken(uid)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${apiBaseUrl}/api/save-template`, {
      method: 'POST', headers: { ...clientHeaders, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(request), signal: controller.signal,
    })
    const raw = await response.text()
    let result: unknown
    try { result = JSON.parse(raw) } catch { result = null }
    if (!response.ok) {
      const message = result && typeof result === 'object' && 'error' in result && typeof result.error === 'string' ? result.error : 'Could not save plan.'
      throw new PlanRequestError(response.status, message)
    }
    if (!result || typeof result !== 'object') throw new Error('Invalid save response.')
    if (!('template' in result) || !result.template || typeof result.template !== 'object'
      || !('id' in result.template) || typeof result.template.id !== 'string') throw new Error('Invalid save response.')
    const template = parseTemplate(result.template.id, uid, result.template)
    // Published before this returns, so Train shows the new plan without waiting for the write.
    if (!request.id) void activateCreatedPlan(uid, template.id, {
      save: (plan) => saveActivePlan(uid, plan),
      readStored: async () => parseActivePlan((await getDocFromServer(doc((await getServices()).firestore, 'users', uid))).data()?.activePlan),
      now: Date.now,
    }).catch(() => undefined)
    return template
  } finally { clearTimeout(timeout); forgetReads() }
}

export async function deletePlanIfUnchanged(uid: string, id: string, baseline: string): Promise<'deleted' | 'absent'> {
  await currentIdToken(uid)
  const { firestore } = await getServices()
  const reference = doc(firestore, 'templates', id)
  return runTransaction(firestore, async (transaction) => {
    const snapshot = await transaction.get(reference)
    if (!snapshot.exists()) return 'absent' as const
    const template = parseTemplate(id, uid, snapshot.data())
    if (templateFingerprint(template) !== baseline) throw new PlanRequestError(409, 'Plan changed. Review it before deleting.')
    transaction.delete(reference)
    return 'deleted' as const
  }).finally(forgetReads)
}

export async function readTemplateBestSet(uid: string, exerciseId: string, source: ExerciseSource, onUnlogged?: () => void): Promise<BestSet | null> {
  const { firestore } = await getServices()
  const snapshot = await getDocs(query(collection(firestore, 'exerciseSessions'),
    where('userId', '==', uid), where('exerciseId', '==', exerciseId),
    where('exerciseSource', '==', source), orderBy('startedAt', 'desc'), limit(1)))
  if (snapshot.empty) {
    if (!snapshot.metadata.fromCache) onUnlogged?.()
    return null
  }
  const data = snapshot.docs[0]!.data()
  if (data.userId !== uid || data.exerciseId !== exerciseId || data.exerciseSource !== source) throw new Error('Invalid exercise history.')
  const bestSetWeight = typeof data.bestSetWeight === 'number' && Number.isFinite(data.bestSetWeight) ? data.bestSetWeight : 0
  return sessionBestSet(data, exerciseId, source, bestSetWeight)
}

export async function readActiveFromServer(uid: string): Promise<ActiveWorkout | null> {
  await currentIdToken(uid)
  const { firestore } = await getServices()
  const snapshot = await getDocFromServer(doc(firestore, 'activeSessions', uid))
  return snapshot.exists() ? parseSessionDocument(uid, snapshot.data()) : null
}

export async function isLaunchSessionClosed(uid: string, sessionId: string): Promise<boolean> {
  const token = await currentIdToken(uid)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${apiBaseUrl}/api/session-launch-outcome`, {
      method: 'POST',
      headers: { ...clientHeaders, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }), signal: controller.signal,
    })
    if (!response.ok) throw new Error('Could not confirm the session outcome.')
    const payload: unknown = await response.json()
    if (!payload || typeof payload !== 'object' || !('status' in payload)
      || (payload.status !== 'closed' && payload.status !== 'open')) throw new Error('Invalid session outcome.')
    return payload.status === 'closed'
  } finally { clearTimeout(timeout) }
}

export async function claimNewActiveSession(uid: string, candidate: ActiveWorkout): Promise<LaunchResult> {
  await currentIdToken(uid)
  const { firestore } = await getServices()
  const reference = doc(firestore, 'activeSessions', uid)
  return runTransaction(firestore, async (transaction) => claimAbsentSession({
    read: async () => {
      const snapshot = await transaction.get(reference)
      return { exists: snapshot.exists(), data: snapshot.exists() ? snapshot.data() : null }
    },
    create: (data) => { transaction.set(reference, data) },
  }, uid, candidate, Math.max(Date.now(), candidate.startedAt)))
}

export async function readExerciseHistory(uid: string, exerciseId: string, source: ExerciseSource) {
  const { firestore } = await getServices()
  const snapshot = await getDocs(query(collection(firestore, 'exerciseSessions'),
    where('userId', '==', uid), where('exerciseId', '==', exerciseId),
    where('exerciseSource', '==', source), orderBy('finishedAt', 'desc'), limit(3)))
  if (!snapshot.empty) markLogged(uid, exerciseId, source)
  return {
    data: parseExerciseHistory(snapshot.docs.map((document) => document.data()), uid, exerciseId, source),
    fromCache: snapshot.metadata.fromCache,
  }
}

export async function readExerciseSteps(uid: string, exerciseId: string, source: ExerciseSource): Promise<ReadResult<StepSession[]>> {
  const { firestore } = await getServices()
  const snapshot = await getDocs(query(collection(firestore, 'exerciseSessions'),
    where('userId', '==', uid), where('exerciseId', '==', exerciseId),
    where('exerciseSource', '==', source), orderBy('startedAt', 'desc'), limit(STEP_SESSION_LIMIT)))
  return {
    data: snapshot.docs.flatMap((document) => {
      const { workoutId, startedAt, bestSetWeight } = document.data()
      return typeof workoutId === 'string' && typeof startedAt === 'number' && typeof bestSetWeight === 'number'
        ? [{ workoutId, startedAt, bestSetWeight }]
        : []
    }),
    fromCache: snapshot.metadata.fromCache,
  }
}

export async function readExerciseMetadata(uid: string): Promise<ReadResult<ExerciseMetadata[]>> {
  const { firestore } = await getServices()
  const snapshot = await getDocs(query(collection(firestore, 'userExercises'), where('userId', '==', uid)))
  return {
    data: snapshot.docs.map((document) => parseCatalogueExercise(document.id, uid, document.data())),
    fromCache: snapshot.metadata.fromCache,
  }
}

const HISTORY_LIMIT = 2_000

export interface WorkoutHistoryData {
  workouts: SavedWorkout[]
  truncated: boolean
}

export async function readWorkoutHistory(uid: string): Promise<ReadResult<WorkoutHistoryData>> {
  const read = workoutReader(uid)
  const { firestore } = await getServices()
  const snapshot = await getDocs(query(
    collection(firestore, 'workouts'),
    where('userId', '==', uid),
    orderBy('startedAt', 'desc'),
    limit(HISTORY_LIMIT + 1),
  ))
  return {
    data: {
      workouts: snapshot.docs.slice(0, HISTORY_LIMIT)
        .map(document => read(document.id, document.data(), snapshot.metadata.fromCache))
        .filter(workout => workout !== null),
      truncated: snapshot.docs.length > HISTORY_LIMIT,
    },
    fromCache: snapshot.metadata.fromCache,
  }
}

export async function readRecentProgressWorkouts(uid: string) {
  await currentIdToken(uid)
  return recentProgressRead(await readRecentWorkoutPage(uid, RECENT_PROGRESS_LIMIT))
}

export async function readWeeklyGoal(uid: string): Promise<number> {
  const { firestore } = await getServices()
  const goal: unknown = (await getDoc(doc(firestore, 'users', uid))).data()?.weeklyGoal
  if (typeof goal !== 'number' || !Number.isInteger(goal) || goal < 1) throw new Error('The profile has no weekly goal.')
  return goal
}

export async function retryProgressMaterialization(uid: string, workoutId: string): Promise<void> {
  const token = await currentIdToken(uid)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${apiBaseUrl}/api/materialize-workout`, {
      method: 'POST', headers: { ...clientHeaders, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workoutId }), signal: controller.signal,
    })
    if (!response.ok) throw new Error('Could not confirm recent workout data.')
    const result: unknown = await response.json()
    if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) throw new Error('Invalid workout sync response.')
  } finally { clearTimeout(timeout) }
}

export async function readProgressSessions(uid: string, fromMs: number, signal?: AbortSignal): Promise<ReadResult<ProgressSessionsResult>> {
  await currentIdToken(uid)
  const { firestore } = await getServices()
  const sessions: ProgressSessionsResult['sessions'] = []
  let cursor: QuerySnapshot['docs'][number] | null = null
  let fromCache = false
  while (sessions.length < PROGRESS_SESSION_LIMIT + 1) {
    checkProgressRead(signal)
    const currentLimit = Math.min(1_000, PROGRESS_SESSION_LIMIT + 1 - sessions.length)
    const base = [where('userId', '==', uid), where('finishedAt', '>=', fromMs), orderBy('finishedAt', 'desc')]
    const snapshot: QuerySnapshot = await getDocs(query(collection(firestore, 'exerciseSessions'), ...base,
      ...(cursor ? [startAfter(cursor)] : []), limit(currentLimit)))
    checkProgressRead(signal)
    fromCache ||= snapshot.metadata.fromCache
    sessions.push(...snapshot.docs.map((document) => parseProgressSession(document.id, uid, document.data())))
    if (snapshot.docs.length < currentLimit) break
    cursor = snapshot.docs.at(-1) ?? null
    if (!cursor) break
  }
  return { data: progressSessionWindow(sessions), fromCache }
}

export async function readLatestProgressRecord(uid: string): Promise<ReadResult<ProgressRecordsResult>> {
  await currentIdToken(uid)
  const { firestore } = await getServices()
  const snapshot = await getDocs(query(
    collection(firestore, 'records'), where('userId', '==', uid), orderBy('lastPerformedAt', 'desc'), limit(1),
  ))
  return {
    data: { records: snapshot.docs.map(document => parseProgressRecord(document.id, uid, document.data())), truncated: false },
    fromCache: snapshot.metadata.fromCache,
  }
}

export async function readProgressRecords(uid: string): Promise<ReadResult<ProgressRecordsResult>> {
  await currentIdToken(uid)
  const { firestore } = await getServices()
  const records: ProgressRecordsResult['records'] = []
  let cursor: QuerySnapshot['docs'][number] | null = null
  let fromCache = false
  while (records.length < 1_001) {
    const currentLimit = Math.min(1_000, 1_001 - records.length)
    const snapshot: QuerySnapshot = await getDocs(query(collection(firestore, 'records'), where('userId', '==', uid),
      ...(cursor ? [startAfter(cursor)] : []), limit(currentLimit)))
    fromCache ||= snapshot.metadata.fromCache
    records.push(...snapshot.docs.map((document) => parseProgressRecord(document.id, uid, document.data())))
    if (snapshot.docs.length < currentLimit) break
    cursor = snapshot.docs.at(-1) ?? null
    if (!cursor) break
  }
  return { data: { records: records.slice(0, 1_000).sort(compareProgressRecords), truncated: records.length > 1_000 }, fromCache }
}

export async function readSavedWorkout(uid: string, workoutId: string): Promise<ReadResult<SavedWorkout | null>> {
  const read = workoutReader(uid)
  const { firestore } = await getServices()
  const snapshot = await getDoc(doc(firestore, 'workouts', workoutId))
  return {
    data: read(workoutId, snapshot.data(), snapshot.metadata.fromCache),
    fromCache: snapshot.metadata.fromCache,
  }
}

export async function replaceActiveSession(uid: string, attempt: LaunchAttempt): Promise<void> {
  const token = await currentIdToken(uid)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${apiBaseUrl}/api/replace-session`, { method: 'POST', headers: { ...clientHeaders, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(attempt), signal: controller.signal })
    const result = await response.json().catch(() => null)
    if ([400, 403, 409].includes(response.status) && result?.error) throw new ReplacementRejectedError('The session or plan changed. Keep your current workout and review the plan before trying again.')
    if (!response.ok || result?.status !== 'replaced' || result?.sessionId !== attempt.candidate.sessionId) throw new Error('Could not confirm replacement.')
  } finally { clearTimeout(timeout) }
}
