import { deleteApp, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore, type DocumentData, type DocumentReference, type Query } from 'firebase-admin/firestore'
import { test, expect, type ExpectedBrowserDiagnostics, type Page } from './fixtures'
import { deleteTemplateByName, discardActiveSession } from './support/accountCleanup'
import { expectAppReady } from './support/appReady'
import { openExercisePicker } from './support/workoutActions'
import type { BrowserDiagnostic } from './support/browserDiagnostics'
import { isExpectedFirestoreOfflineDiagnostic } from './support/offlineDiagnostics'
import { setFirestoreNetworkEnabled, waitForActiveSessionWrite } from './support/firestoreBrowserBridge'
import {
  cleanupWorkoutLifecycleState,
  closeWorkoutLifecycleEmulator,
  readLifecycleActiveSession,
  readLifecycleClosedSession,
  seedLifecycleActiveSession,
} from './support/workoutLifecycleEmulator'

const REPLACE_TEMPLATE_NAME = '_E2E Launch Replace_'
const OFFLINE_TEMPLATE_NAME = '_E2E Launch Offline_'
const CLEARDOT_URL = 'https://www.google.com/images/cleardot.gif'

function isExpectedTemplateLaunchOfflineDiagnostic(entry: BrowserDiagnostic): boolean {
  if (isExpectedFirestoreOfflineDiagnostic(entry)) return true

  if (entry.kind === 'console' && (
    entry.message === '[useTemplateWorkoutLaunch] launch failed FirebaseError: Connection failed.'
    || entry.message === '[useTemplateWorkoutLaunch] launch failed FirebaseError: Failed to get document because the client is offline.'
    // Launch revalidates the plan on the server first, which fails offline.
    || entry.message.startsWith('[useTemplateWorkoutLaunch] launch failed FirebaseError: Failed to get document from server.')
  )) return true

  return entry.kind === 'requestfailed'
    && (entry.message === 'net::ERR_INTERNET_DISCONNECTED' || entry.message === 'csp')
    && Boolean(entry.url?.startsWith(CLEARDOT_URL))
    || entry.kind === 'console'
      && entry.message === 'Failed to load resource: net::ERR_INTERNET_DISCONNECTED'
      && Boolean(entry.url?.startsWith(CLEARDOT_URL))
    || entry.kind === 'console'
      && new RegExp(
        `^Loading the image '${CLEARDOT_URL.replaceAll('.', '\\.')}\\?[^']+' `
        + 'violates the following Content Security Policy directive: '
        + `"img-src 'self' data:". The action has been blocked\\.$`,
      ).test(entry.message)
}

function workoutExerciseRow(page: Page, exerciseName: string) {
  return page.locator('.workout-exercise-card').filter({ hasText: exerciseName }).first()
}

async function waitForWorkoutState(page: Page): Promise<void> {
  await Promise.race([
    page.getByRole('button', { name: 'Discard and start again' }).waitFor({ state: 'visible', timeout: 25_000 }),
    page.getByRole('button', { name: 'Finish', exact: true }).first().waitFor({ state: 'visible', timeout: 25_000 }),
    page.getByRole('button', { name: 'Start a new session' }).waitFor({ state: 'visible', timeout: 25_000 }),
    page.getByRole('button', { name: 'Add exercise', exact: true }).first().waitFor({ state: 'visible', timeout: 25_000 }),
  ])
}

async function createLaunchTemplate(page: Page, templateName: string): Promise<void> {
  await page.goto('/templates/new')
  await expectAppReady(page, '/templates/new')

  await page.getByPlaceholder('Name your plan').fill(templateName)
  await openExercisePicker(page)

  const picker = page.getByRole('dialog', { name: 'Add exercises' })
  await expect(picker).toBeVisible({ timeout: 5_000 })
  await picker.getByPlaceholder('Search exercises').fill('Squat')
  const squat = picker.locator('button').filter({ hasText: /squat/i }).first()
  await expect(squat).toBeVisible({ timeout: 5_000 })
  await squat.click()
  await picker.getByRole('button', { name: 'Add 1 exercise' }).click()
  await expect(picker).not.toBeVisible({ timeout: 5_000 })

  await page.getByRole('button', { name: 'Save plan' }).click()
  await page.waitForURL('/templates', { timeout: 15_000 })
  await expect(page.getByRole('heading', { name: 'Open ' + templateName, exact: true }).first()).toBeVisible({ timeout: 10_000 })
}

async function startFreshSessionWithExercise(page: Page, exerciseName: string, replay?: ExpectedBrowserDiagnostics): Promise<void> {
  await discardActiveSession(page)
  await page.goto('/workout/new')
  await expectAppReady(page, '/workout/new', 25_000)
  await waitForWorkoutState(page)

  const startButton = page.getByRole('button', { name: 'Start a new session' })
  if (replay && process.env.E2E_BACKEND === 'emulator') {
    // The create landed but the transaction saw the reply to its replay.
    let replayedUrl = ''
    await page.route('**/documents:commit*', async route => {
      const { writes } = route.request().postDataJSON()
      expect(writes).toHaveLength(1)
      expect(writes[0].currentDocument).toEqual({ exists: false })
      expect(writes[0].update.name).toContain('/documents/activeSessions/')
      expect((await route.fetch()).status()).toBe(200)
      const { sessionId, sessionRevision } = writes[0].update.fields
      expect(await readLifecycleActiveSession()).toMatchObject({
        sessionId: sessionId.stringValue, sessionRevision: sessionRevision.stringValue,
      })
      const duplicate = await route.fetch()
      expect(duplicate.status()).toBe(409)
      replayedUrl = route.request().url()
      await route.fulfill({ response: duplicate })
    }, { times: 1 })
    await replay.during('the confirmed session already exists on replay',
      entry => entry.kind === 'console' && entry.url === replayedUrl && entry.message.includes('409 (Conflict)'),
      async () => {
        await startButton.click()
        await openExercisePicker(page)
      })
  } else {
    if (await startButton.isVisible()) await startButton.click()
    await openExercisePicker(page)
  }

  const picker = page.getByRole('dialog', { name: 'Add exercise' })
  await expect(picker).toBeVisible({ timeout: 5_000 })
  await picker.getByPlaceholder('Search exercises').fill(exerciseName)
  const exercise = picker.locator('button').filter({ hasText: new RegExp(exerciseName, 'i') }).first()
  await expect(exercise).toBeVisible({ timeout: 5_000 })
  await exercise.click()
  await expect(picker).not.toBeVisible({ timeout: 5_000 })
  await expect(workoutExerciseRow(page, exerciseName)).toBeVisible({ timeout: 8_000 })

  await waitForActiveSessionWrite(page, exerciseName)
}

test.describe('Template launch contract', () => {
  test('cancel keeps the current session and confirm replaces it from plans', async ({ page, cleanup, expectedBrowserDiagnostics }) => {
    cleanup.add('delete replace template', () => deleteTemplateByName(page, REPLACE_TEMPLATE_NAME))
    cleanup.add('discard active session', () => discardActiveSession(page))
    await createLaunchTemplate(page, REPLACE_TEMPLATE_NAME)

    if (process.env.E2E_BACKEND === 'emulator') cleanup.add('close the local workout fixture', closeWorkoutLifecycleEmulator)
    await startFreshSessionWithExercise(page, 'Bench Press', expectedBrowserDiagnostics)
    await page.goto('/templates')

    const launch = page.getByRole('button', {
      name: `Open ${REPLACE_TEMPLATE_NAME}`,
      exact: true,
    })
    await expect(launch).toBeVisible({ timeout: 15_000 })
    await launch.click()
    await page.getByRole('button', { name: 'Start workout', exact: true }).click()

    const dialog = page.getByRole('dialog').filter({ hasText: 'Replace active session?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Keep current session' }).click()

    await page.goto('/workout/new')
    await expect(page.getByText('Bench Press', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Squat', { exact: true })).toHaveCount(0)

    await page.goto('/templates')
    await launch.click()
    await page.getByRole('button', { name: 'Start workout', exact: true }).click()
    await dialog.getByRole('button', { name: 'Start plan' }).click()

    await expect(page).toHaveURL('/workout/new', { timeout: 10_000 })
    await expect(page.getByText('Squat', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Bench Press', { exact: true })).toHaveCount(0)
  })

  for (const change of ['during confirmation', 'after discard'] as const) {
    test(`plan start protects a concurrent edit ${change}`, async ({ page, cleanup, expectedBrowserDiagnostics }) => {
      test.skip(process.env.E2E_BACKEND !== 'emulator', 'Simulates a second device on the local Firestore emulator')
      const sessionId = 'phase-1-plan-active'
      const competingId = change === 'after discard' ? 'phase-1-plan-new' : sessionId
      cleanup.add('close the local workout fixture', closeWorkoutLifecycleEmulator)
      cleanup.add('remove the simulated sessions', cleanupWorkoutLifecycleState)
      cleanup.add('delete replace template', () => deleteTemplateByName(page, REPLACE_TEMPLATE_NAME))
      await cleanupWorkoutLifecycleState()
      await createLaunchTemplate(page, REPLACE_TEMPLATE_NAME)
      await seedLifecycleActiveSession({ sessionId })
      await page.goto('/templates')
      await page.getByRole('button', { name: `Open ${REPLACE_TEMPLATE_NAME}`, exact: true }).click()
      await page.getByRole('button', { name: 'Start workout', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Replace active session?' })
      await expect(dialog).toBeVisible()

      const edit = () => seedLifecycleActiveSession({ sessionId: competingId, reps: '9' })
      if (change === 'during confirmation') {
        await edit()
      } else {
        await page.route('**/api/discard-session', async route => {
          const response = await route.fetch()
          await edit()
          await route.fulfill({ response })
        }, { times: 1 })
      }

      await expectedBrowserDiagnostics.allowing(
        'the version confirmed for replacement has changed',
        entry => change === 'during confirmation' && entry.kind === 'console'
          && entry.message.includes('409 (Conflict)') && entry.url?.includes('/api/discard-session') === true,
        async () => {
          await dialog.getByRole('button', { name: 'Start plan' }).click()
          await page.getByText(/^The session changed\b/).or(
            page.getByRole('button', { name: 'Finish', exact: true }),
          ).first().waitFor()
        },
      )
      const current = await readLifecycleActiveSession()
      expect(current?.sessionId).toBe(competingId)
      expect(current?.exercises[0].sets[0].reps).toBe('9')
      await expect(page).toHaveURL('/templates')
      expect(await readLifecycleClosedSession(competingId)).toBeNull()
      if (change === 'after discard') expect(await readLifecycleClosedSession(sessionId)).toMatchObject({ outcome: 'discarded' })
    })
  }

  test('offline launch stays retryable on the source page and preserves its target', async ({
    context,
    page,
    cleanup,
    expectedBrowserDiagnostics,
  }) => {
    cleanup.add('delete offline template', () => deleteTemplateByName(page, OFFLINE_TEMPLATE_NAME))
    cleanup.add('discard active session', () => discardActiveSession(page))
    await createLaunchTemplate(page, OFFLINE_TEMPLATE_NAME)

    await page.goto('/templates')
    await expectAppReady(page, '/templates')
    const launch = page.getByRole('button', {
      name: `Open ${OFFLINE_TEMPLATE_NAME}`,
      exact: true,
    })
    await expect(launch).toHaveCount(1)
    await expect(launch).toBeVisible({ timeout: 15_000 })

    await startFreshSessionWithExercise(page, 'Bench Press')
    const minimize = page.getByRole('button', { name: 'Back to Train' })
    if (await minimize.isVisible()) await minimize.click()
    else await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Train', exact: true }).click()
    await page.getByRole('navigation', { name: 'Train sections' }).getByRole('button', { name: 'Plans' }).click()
    await expectAppReady(page, '/templates')
    await expect(launch).toBeVisible({ timeout: 15_000 })

    const dialog = page.getByRole('dialog').filter({ hasText: 'Replace active session?' })
    await expectedBrowserDiagnostics.during(
      'intentional offline template launch',
      isExpectedTemplateLaunchOfflineDiagnostic,
      async () => {
        try {
          await launch.click()
          await page.getByRole('button', { name: 'Start workout', exact: true }).click()
          await expect(dialog).toBeVisible({ timeout: 5_000 })

          if (process.env.E2E_BACKEND === 'emulator') await setFirestoreNetworkEnabled(page, false)
          await context.setOffline(true)
          await dialog.getByRole('button', { name: 'Start plan' }).click()

          const matchingCard = page.locator('article').filter({
            has: page.getByRole('heading', { name: 'Open ' + OFFLINE_TEMPLATE_NAME, exact: true }),
          })
          await expect(matchingCard.getByRole('alert')).toHaveText(
            /Could not start the plan\./,
            { timeout: 15_000 },
          )
          await expect(page).toHaveURL('/templates')
        } finally {
          await context.setOffline(false)
          if (process.env.E2E_BACKEND === 'emulator') await setFirestoreNetworkEnabled(page, true)
        }
      },
    )

    const matchingCard = page.locator('article').filter({
      has: page.getByRole('heading', { name: 'Open ' + OFFLINE_TEMPLATE_NAME, exact: true }),
    })
    await matchingCard.getByRole('button', { name: 'Try again' }).click()

    await expect(page).toHaveURL('/workout/new', { timeout: 15_000 })
    await expect(page.getByText('Squat', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Bench Press', { exact: true })).toHaveCount(0)
  })
})

test.describe('Chosen day on the server', () => {
  test.use({ storageState: { cookies: [], origins: [] } })
  const APP = 'template-launch-chosen-day'
  test.afterAll(async () => { await Promise.all(getApps().filter((app) => app.name === APP).map(deleteApp)) })

  function admin() {
    if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080') throw new Error('Needs the local Firestore emulator.')
    return getFirestore(getApps().find((app) => app.name === APP) ?? initializeApp({ projectId: 'demo-ironlog' }, APP))
  }
  // Resolves on the first snapshot that matches; the test timeout bounds the wait.
  function docWhere(ref: DocumentReference, match: (data: DocumentData | undefined) => boolean): Promise<DocumentData | undefined> {
    return new Promise((resolve, reject) => {
      const stop = ref.onSnapshot((snapshot) => { if (match(snapshot.data())) { stop(); resolve(snapshot.data()) } }, reject)
    })
  }
  function firstOf(query: Query): Promise<DocumentData> {
    return new Promise((resolve, reject) => {
      const stop = query.onSnapshot((snapshot) => { if (!snapshot.empty) { stop(); resolve(snapshot.docs[0]!.data()) } }, reject)
    })
  }

  test('a day chosen in Change workout survives a reload and a discarded start, and ends once its workout is finished', async ({ page, request }) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    const email = `chosen-day-${Date.now()}-${Math.round(Math.random() * 1e6)}@ironlog.local`
    const password = process.env.TEST_PASSWORD!
    const signUp = await request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key', { data: { email, password, returnSecureToken: true } })
    const { localId: uid } = await signUp.json() as { localId: string }
    const db = admin()
    const createdAt = Date.now() - 30 * 86_400_000
    const day = (index: number, exerciseId: string, name: string) => ({ id: `day-${index}`, name: `Day ${index}`, exercises: [{ exerciseId, exerciseSource: 'global', name, sets: 3, targetReps: 8, targetWeight: 60 }] })
    const planId = `${uid}-four-days`
    await db.collection('users').doc(uid).set({ displayName: 'Chosen', weeklyGoal: 3, primaryGoal: 'strength', units: 'kg', createdAt })
    await db.collection('templates').doc(planId).set({
      userId: uid, name: 'Four days', createdAt, updatedAt: createdAt,
      days: [day(1, 'squat', 'Squat'), day(2, 'bench-press', 'Bench Press'), day(3, 'deadlift', 'Deadlift'), day(4, 'barbell-row', 'Barbell Row')],
    })
    const profile = db.collection('users').doc(uid)

    await page.goto('/login')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL('/dashboard', { timeout: 20_000 })
    // With no workouts the queue offers day 1.
    await expect(page.getByRole('button', { name: 'Start workout · Day 1', exact: true })).toBeVisible({ timeout: 15_000 })

    await page.getByRole('button', { name: 'Change workout' }).click()
    const picker = page.getByRole('dialog', { name: 'Choose a workout' })
    await picker.getByRole('button', { name: 'Select Day 3 from plan Four days' }).click()
    const chosen = (await docWhere(profile, (data) => data?.activePlan?.dayId === 'day-3'))!.activePlan as { setAt: number }

    await page.reload()
    const startDay3 = page.getByRole('button', { name: 'Start workout · Day 3', exact: true })
    await expect(startDay3).toBeVisible({ timeout: 15_000 })

    // A discarded session leaves no workout and the choice stands.
    await startDay3.click()
    await page.waitForURL('/workout/new', { timeout: 15_000 })
    await discardActiveSession(page)
    await expect(startDay3).toBeVisible({ timeout: 15_000 })
    expect((await profile.get()).get('activePlan')).toEqual({ templateId: planId, dayId: 'day-3', setAt: chosen.setAt })

    await startDay3.click()
    await page.waitForURL('/workout/new', { timeout: 15_000 })
    const panel = page.getByRole('region', { name: 'Current set' })
    await panel.getByRole('button', { name: /^Log set 1 for Deadlift/ }).click()
    await page.getByRole('button', { name: 'Finish', exact: true }).first().click()
    const finalized = page.waitForResponse((response) => response.url().includes('/api/finalize-workout') && response.ok())
    await page.getByRole('dialog', { name: /^Finish .+\?$/ }).getByRole('button', { name: /^Save 1 set and finish/ }).click()
    await finalized
    const workout = await firstOf(db.collection('workouts').where('userId', '==', uid))
    expect(workout).toMatchObject({ templateId: planId, planDayId: 'day-3' })

    // Back on Train from the summary: every Start it offers from the first frame is the next day's, never the finished one's.
    await expect(page.locator('.workout-exercise-row').first()).toBeVisible({ timeout: 15_000 })
    await page.evaluate(() => {
      const offered: string[] = []
      ;(window as unknown as { offered: string[] }).offered = offered
      new MutationObserver(() => {
        const button = document.querySelector('.train-dock .workout-set-panel-action:not([data-quiet])')
        const start = button?.getAttribute('aria-label') ?? button?.textContent
        if (start && offered.at(-1) !== start) offered.push(start)
      }).observe(document.body, { childList: true, subtree: true, characterData: true })
    })
    await page.getByRole('button', { name: 'Back to Train' }).first().click()
    await expect(page.getByRole('button', { name: /View result · .+ · 1 set/ })).toBeVisible({ timeout: 15_000 })
    expect(await page.evaluate(() => (window as unknown as { offered: string[] }).offered)).toEqual(['Start Day 4'])

    await page.goto('/dashboard')
    await expect(page.getByRole('button', { name: 'Start Day 4', exact: true })).toBeVisible({ timeout: 15_000 })
    const settled = (await docWhere(profile, (data) => data?.activePlan?.dayId === null))!.activePlan
    expect(settled).toEqual({ templateId: planId, dayId: null, setAt: workout.startedAt })
  })
})
