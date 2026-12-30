import { deleteApp, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { APIRequestContext, Page } from '@playwright/test'
import { test, expect } from './fixtures'

const SETS: [string, string, number, number, string, string][] = [
  ['bench-press', 'Bench Press', 4, 4, '80', '8'], ['lat-pulldown', 'Lat Pulldown', 3, 3, '65', '10'], ['seated-cable-row', 'Seated Cable Row', 3, 0, '60', '10'],
  ['db-lateral-raise', 'Lateral Raise', 3, 0, '10', '12'], ['db-curl', 'Dumbbell Curl', 3, 0, '14', '10'], ['tricep-pushdown', 'Tricep Pushdown', 3, 0, '30', '12'],
]

// The plan an Upper session can come from, as written: the session's exercises at their logged weights and reps.
const PLAN = {
  name: 'Upper Lower',
  days: [
    { id: 'lower', name: 'Lower', exercises: [{ exerciseId: 'back-squat', exerciseSource: 'global', name: 'Back Squat', sets: 4, targetReps: 6, targetWeight: 100 }] },
    { id: 'upper', name: 'Upper Body', exercises: SETS.map(([exerciseId, name, sets, , weight, reps]) => ({ exerciseId, exerciseSource: 'global', name, sets, targetReps: Number(reps), targetWeight: Number(weight) })) },
  ],
}

// A fresh account in an Upper session at minute 31: Bench and Pulldown logged, a set every 3.4 min from minute 4.
// From a plan, Bench's last session had 82.5 kg as its best set.
async function openSession(page: Page, request: APIRequestContext, fromPlan = false) {
  const email = `cut-${Date.now()}-${Math.round(Math.random() * 1e6)}@ironlog.local`
  const signUp = await request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key', { data: { email, password: process.env.TEST_PASSWORD!, returnSecureToken: true } })
  expect(signUp.ok()).toBe(true)
  const uid = (await signUp.json()).localId as string
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(process.env.TEST_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/onboarding', { timeout: 20_000 })
  await page.getByLabel('Name').fill('Cut E2E')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL('/dashboard', { timeout: 20_000 })

  const app = initializeApp({ projectId: 'demo-ironlog' }, `cut-${uid}`)
  const db = getFirestore(app)
  const startedAt = Date.now() - 31 * 60_000
  let n = 0
  const exercises = SETS.map(([exerciseId, name, total, logged, weight, reps]) => ({
    exerciseId, exerciseSource: 'global', name,
    sets: Array.from({ length: total }, (_, index) => (index < logged
      ? { weight, reps, done: true, completedAt: startedAt + Math.round((4 + 3.4 * n++) * 60_000) }
      : { weight, reps, done: false })),
  }))
  if (fromPlan) {
    await db.doc(`templates/plan-${uid}`).set({ ...PLAN, userId: uid, createdAt: startedAt, updatedAt: startedAt })
    await db.doc(`exerciseSessions/last-${uid}`).set({ userId: uid, workoutId: `last-${uid}`, exerciseId: 'bench-press', exerciseSource: 'global', startedAt: startedAt - 3 * 86_400_000, totalSets: 4, totalReps: 32, totalVolume: 2640, bestSetWeight: 82.5, bestSetReps: 8, sets: [] })
  }
  await db.doc(`activeSessions/${uid}`).set({
    userId: uid, sessionId: `cut-${uid}`, sessionRevision: 'cut-1', startedAt, label: 'Upper Body', exercises, updatedAt: Date.now(),
    ...(fromPlan ? { templateId: `plan-${uid}`, planDayId: 'upper' } : { templateId: null }),
  })

  await page.goto('/dashboard')
  await page.getByRole('button', { name: 'Return to workout' }).click()
  return { app, db, uid }
}

async function openSheet(page: Page, request: APIRequestContext) {
  const opened = await openSession(page, request)
  const sliders = page.getByRole('button', { name: 'Shorten', exact: true }).locator('svg')
  await expect(sliders).toBeVisible()
  const icon = (await sliders.boundingBox())!
  await page.mouse.click(icon.x + icon.width / 2, icon.y + icon.height / 2)
  const sheet = page.getByRole('dialog', { name: 'Adjust time' })
  await expect(sheet.getByText(/7 sets logged/)).toBeVisible()
  await expect(sheet.locator('.session-cut-total')).toContainText('12')
  await expect(sheet.getByText('Bench Press')).toHaveCount(0)
  return { ...opened, sheet }
}

test.describe('Shorten mid-session', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('15 minutes left drops the covered row, runs the circuit and finishes with the cut on record', async ({ page, request }) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    await page.clock.install()
    const { app, db, uid, sheet } = await openSheet(page, request)
    try {
      await sheet.getByRole('button', { name: 'Select 15 minutes' }).click()
      // Shortening keeps exercises apart unless supersets are switched on.
      await expect(sheet.getByText('Circuit', { exact: true })).toHaveCount(0)
      await sheet.getByRole('switch', { name: 'Supersets' }).click()
      await expect(sheet.locator('.session-cut-total small')).toHaveText('12')
      await expect(sheet.locator('.session-cut-total b')).toHaveText('9')
      await expect(sheet.getByText('Circuit', { exact: true })).toBeVisible()
      const out = sheet.locator('.cut-row').filter({ hasText: 'Seated Cable Row' })
      await expect(out.getByRole('img', { name: '3 sets, out' })).toBeVisible()
      await sheet.getByRole('button', { name: 'Shorten workout' }).click()
      await expect(sheet).toBeHidden()

      await expect.poll(async () => (await db.doc(`activeSessions/${uid}`).get()).data()?.compression?.cut?.leftMin, { timeout: 15_000 }).toBe(15)
      const saved = (await db.doc(`activeSessions/${uid}`).get()).data()!
      expect(saved.exercises.map((exercise: { exerciseId: string; group?: string }) => `${exercise.exerciseId}@${exercise.group ?? '-'}`))
        .toEqual(['bench-press@-', 'lat-pulldown@-', 'db-lateral-raise@g1', 'db-curl@g1', 'tricep-pushdown@g1'])

      // The time line now says when it ends, and the circuit is one block done in rounds: raise, curl, pushdown.
      await expect(page.locator('.time-control')).toContainText(/left · finish by /)
      await expect(page.getByRole('button', { name: 'Change', exact: true })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Circuit', exact: true })).toBeVisible()
      const panel = page.getByRole('region', { name: 'Current set' })
      for (const [letter, name] of [['A', 'Lateral Raise'], ['B', 'Dumbbell Curl'], ['C', 'Tricep Pushdown']]) {
        await expect(panel).toContainText(`${letter} · ${name}`)
        await page.clock.fastForward(1000)
        await page.getByRole('button', { name: 'Log set' }).click()
      }
      // The rest bar names only the rest; the next round's first member shows again once it is skipped.
      await expect(panel).toContainText('Rest')
      await page.getByRole('button', { name: 'Skip rest' }).click()
      await expect(panel).toContainText('A · Lateral Raise')
      await page.getByRole('button', { name: 'Finish', exact: true }).first().click()
      const review = page.getByRole('dialog', { name: 'Finish Upper Body?' })
      await expect(review).toContainText('10 of 16 sets logged')
      await review.getByRole('button', { name: 'Save 10 sets and finish' }).click()
      await expect.poll(async () => (await db.doc(`workouts/cut-${uid}`).get()).data()?.compression?.cut?.leftMin, { timeout: 20_000 }).toBe(15)
      const workout = (await db.doc(`workouts/cut-${uid}`).get()).data()!
      expect(workout.sessionSetCount).toBe(16)
      expect(workout.exercises.map((exercise: { exerciseId: string }) => exercise.exerciseId)).not.toContain('seated-cable-row')
      await expect(page.getByRole('heading', { name: 'Workout saved' })).toBeVisible()
      expect(workout.exercises.flatMap((exercise: { sets: unknown[] }) => exercise.sets)).toHaveLength(10)

      await page.getByRole('button', { name: 'Done', exact: true }).dblclick()
      await expect(page).toHaveURL('/dashboard')
      await page.getByRole('button', { name: /View result/ }).click()
      await expect(page).toHaveURL(`/workout/cut-${uid}`)
      await expect(page.getByRole('heading', { name: 'Upper Body' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Done', exact: true })).toHaveCount(0)
      expect((await db.doc(`activeSessions/${uid}`).get()).exists).toBe(false)
    } finally {
      await deleteApp(app)
    }
  })

  test('Finish by a clock time cuts to the minutes left and records the clock', async ({ page, request }) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    // No sheet motion, so the position is read after layout, not mid-animation.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { app, db, uid, sheet } = await openSheet(page, request)
    try {
      await sheet.getByRole('button', { name: /Time available, switch/ }).click()
      await sheet.getByRole('button', { name: /^Edit finish time / }).click()
      const editor = page.getByRole('dialog', { name: 'Finish by' })
      const minus = editor.getByRole('button', { name: 'Five minutes earlier' })
      const before = await minus.boundingBox()
      await minus.click()
      await minus.click()
      if (test.info().project.name === 'mobile') expect((await minus.boundingBox())?.y).toBe(before?.y)
      await editor.getByRole('button', { name: 'Preview changes' }).click()
      await expect(editor).toBeHidden()
      await expect(sheet.locator('.session-cut-total small')).toHaveText('12')
      await sheet.getByRole('button', { name: 'Shorten workout' }).click()
      await expect(sheet).toBeHidden()
      await expect.poll(async () => (await db.doc(`activeSessions/${uid}`).get()).data()?.compression?.cut?.clock, { timeout: 15_000 }).toBe(true)
    } finally {
      await deleteApp(app)
    }
  })

  test('Plan in the header shows the day as written with last time\'s weights, also after Shorten', async ({ page, request }) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    const { app, db, uid } = await openSession(page, request, true)
    try {
      const asWritten = ['Bench Press4 × 882.5 kg', 'Lat Pulldown3 × 1065 kg', 'Seated Cable Row3 × 1060 kg', 'Lateral Raise3 × 1210 kg', 'Dumbbell Curl3 × 1014 kg', 'Tricep Pushdown3 × 1230 kg']
      const planButton = page.getByRole('button', { name: 'Plan', exact: true })
      const preview = page.getByRole('dialog', { name: 'Upper Body' })
      await expect(planButton).toBeVisible()
      const target = await planButton.boundingBox()
      expect(target?.width).toBeGreaterThanOrEqual(44)
      expect(target?.height).toBeGreaterThanOrEqual(44)
      await planButton.click()
      await expect(preview.getByText('Upper Lower · Day 2 of 2')).toBeVisible()
      await expect(preview.locator('.train-fill-row')).toHaveText(asWritten)
      await preview.getByRole('button', { name: 'Close' }).click()
      await expect(preview).toBeHidden()

      await page.getByRole('button', { name: 'Shorten', exact: true }).click()
      const sheet = page.getByRole('dialog', { name: 'Adjust time' })
      await sheet.getByRole('button', { name: 'Select 15 minutes' }).click()
      await sheet.getByRole('button', { name: 'Shorten workout' }).click()
      await expect(sheet).toBeHidden()
      await expect.poll(async () => (await db.doc(`activeSessions/${uid}`).get()).data()?.compression?.cut?.leftMin, { timeout: 15_000 }).toBe(15)

      // The session lost Seated Cable Row and sets elsewhere; the plan's day did not.
      await planButton.click()
      await expect(preview.locator('.train-fill-row')).toHaveText(asWritten)
      await expect(preview.locator('[data-state], .train-fill-seam, .train-fill b')).toHaveCount(0)
    } finally {
      await deleteApp(app)
    }
  })
})
