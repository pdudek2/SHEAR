import { deleteApp, initializeApp } from 'firebase-admin/app'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'
import type { APIRequestContext, Page } from '@playwright/test'
import { test, expect, type CleanupRegistry } from './fixtures'
import { expectAppReady } from './support/appReady'
import { atTop, tap } from './support/firstScreen'
import { freshAccount, LEGS_LONG, seedTrainPlans } from './support/trainFixture'

// The gate for Train's tasks: every task starts on Train at the top, each tap lands on a target that is on the screen
// and uncovered, and each ends on stored data. Budgets from PRODUCT.md, "reguły apki i Train jako całość".
test.describe('Train tasks on a phone', () => {
  test.use({ viewport: { width: 393, height: 852 }, storageState: { cookies: [], origins: [] } })
  test.skip(({ isMobile }) => !isMobile, 'Phone tap budgets')
  test.skip(() => process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')

  // A new account whose Train shows Legs of "Strength block": eight exercises, two days in the plan.
  async function account(page: Page, request: APIRequestContext, cleanup: CleanupRegistry) {
    const uid = await freshAccount(page, request, 'train')
    const app = initializeApp({ projectId: 'demo-ironlog' }, `train-${uid}`)
    cleanup.add('admin app', () => deleteApp(app))
    const db = getFirestore(app)
    return { uid, db, plans: await seedTrainPlans(db, uid) }
  }
  const session = async (db: Firestore, uid: string) => (await db.doc(`activeSessions/${uid}`).get()).data()
  const ownExercises = async (db: Firestore, uid: string) => (await db.collection('userExercises').where('userId', '==', uid).get()).docs.map((doc) => doc.get('name'))
  const weekCounts = async (page: Page, count: string) => (await page.getByRole('main').innerText()).match(new RegExp(`\\b${count}\\b`, 'g'))

  test('today\'s day starts in one tap, Plans is one tap away above eight exercises, and the week is counted once', async ({ page, request, cleanup }) => {
    const { uid, db } = await account(page, request, cleanup)
    await atTop(page)
    await expect(page.locator('.train-title')).toHaveText('Legs')
    await expect(page.locator('.train-fill-row')).toHaveCount(8)
    await expect(page.getByRole('group', { name: 'This week' })).toContainText('0 of 3')
    expect(await weekCounts(page, '0 of 3')).toHaveLength(1)

    const toPlans = { count: 0 }
    await tap(page.getByRole('navigation', { name: 'Train sections' }).getByRole('button', { name: 'Plans', exact: true }), toPlans)
    await expect(page).toHaveURL('/templates')
    await expect(page.getByRole('navigation', { name: 'Train sections' }).getByRole('button', { name: 'Exercises', exact: true })).toBeInViewport({ ratio: 1 })

    await atTop(page)
    const toStart = { count: 0 }
    await tap(page.getByRole('button', { name: 'Start Legs' }), toStart)
    await page.waitForURL('/workout/new', { timeout: 15_000 })
    expect([toPlans.count, toStart.count]).toEqual([1, 1])
    expect((await session(db, uid))?.exercises.map((exercise: { name: string }) => exercise.name)).toEqual(LEGS_LONG.map(([, name]) => name))
  })

  test('a running workout is Train\'s list, with Plans, the way back and Shorten one tap each', async ({ page, request, cleanup }) => {
    const { uid, db, plans } = await account(page, request, cleanup)
    const startedAt = Date.now() - 20 * 60_000
    const exercises = ([['squat', 'Squat', 4, 4], ['romanian-dl', 'Romanian Deadlift', 3, 1], ['leg-press', 'Leg Press', 3, 0]] as const).map(([exerciseId, name, total, logged]) => ({
      exerciseId, exerciseSource: 'global', name,
      sets: Array.from({ length: total }, (_, index) => (index < logged ? { weight: '100', reps: '8', done: true, completedAt: startedAt + (index + 1) * 180_000 } : { weight: '100', reps: '8', done: false })),
    }))
    await db.doc(`activeSessions/${uid}`).set({ userId: uid, sessionId: `train-${uid}`, sessionRevision: 'train-1', startedAt, templateId: plans.strength, planDayId: 'day-1', label: 'Legs', exercises, updatedAt: Date.now() })

    await atTop(page)
    await expect(page.locator('.train-title')).toHaveText('Legs')
    await expect(page.getByRole('main')).toContainText('In progress')
    await expect(page.getByRole('progressbar', { name: 'Sets done' })).toHaveAttribute('aria-valuetext', '5 of 10 sets')
    const rows = page.locator('.train-fill-row')
    await expect(rows).toHaveCount(3)
    await expect(rows.nth(0)).toHaveAttribute('data-state', 'done')
    await expect(rows.nth(0)).toContainText('Done')
    await expect(rows.nth(1)).toContainText('Set 2 of 3')
    await expect(page.locator('.train-fill-row[data-state="done"]')).toHaveCount(1)
    await expect(page.getByRole('group', { name: 'This week' })).toHaveCount(0)

    const taps = { count: 0 }
    await tap(page.locator('.train-plan-line'), taps)
    await expect(page).toHaveURL('/templates')

    await atTop(page)
    await tap(page.getByRole('button', { name: 'Return to workout' }), taps)
    await expect(page).toHaveURL('/workout/new')

    await atTop(page)
    await tap(page.getByRole('region', { name: 'Active workout' }).getByRole('button', { name: /^~\d+ min left, Shorten$/ }), taps)
    await expect(page).toHaveURL('/workout/new')
    await expect(page.getByRole('dialog', { name: 'Shorten' })).toBeVisible()
    expect(taps.count).toBe(3)
    expect((await session(db, uid))?.sessionId).toBe(`train-${uid}`)
  })

  test('another day is chosen and started in three taps, the choice survives a reload, and a one-day plan has one name', async ({ page, request, cleanup }) => {
    const { uid, db, plans } = await account(page, request, cleanup)
    await atTop(page)
    const taps = { count: 0 }
    await tap(page.getByRole('button', { name: 'Change workout' }), taps)
    await tap(page.getByRole('dialog', { name: 'Choose a workout' }).getByRole('button', { name: 'Select Plan siłowy' }), taps)
    await expect(page.locator('.train-title')).toHaveText('Plan siłowy')
    await expect.poll(async () => (await db.doc(`users/${uid}`).get()).get('activePlan')).toMatchObject({ templateId: plans.silowy, dayId: 'day-1' })

    await page.reload()
    await expectAppReady(page, '/dashboard')
    await expect(page.locator('.train-title')).toHaveText('Plan siłowy')
    await expect(page.getByText('Dzień 1')).toHaveCount(0)

    // A short screen takes its height from the rows before the page scrolls; at 48 px they stop and the last row is reached by scrolling.
    const fit = () => page.evaluate(() => {
      const scroll = document.documentElement.scrollHeight - window.innerHeight
      window.scrollTo(0, scroll)
      const rows = [...document.querySelectorAll('.train-fill-row')].map((row) => row.getBoundingClientRect())
      const hidden = Math.max(0, Math.round(rows.at(-1)!.bottom - document.querySelector('.train-dock')!.getBoundingClientRect().top))
      window.scrollTo(0, 0)
      return { row: Math.round(rows[0]!.height), scroll: Math.sign(scroll), hidden }
    })
    await expect(page.locator('.train-fill-row')).toHaveCount(3)
    expect(await fit()).toEqual({ row: 64, scroll: 0, hidden: 0 })
    await page.setViewportSize({ width: 393, height: 540 })
    expect(await fit()).toEqual({ row: 57, scroll: 0, hidden: 0 })
    await page.setViewportSize({ width: 393, height: 500 })
    expect(await fit()).toEqual({ row: 48, scroll: 1, hidden: 0 })
    await page.setViewportSize({ width: 393, height: 852 })

    await tap(page.getByRole('button', { name: 'Start Plan siłowy' }), taps)
    await page.waitForURL('/workout/new', { timeout: 15_000 })
    expect(taps.count).toBeLessThanOrEqual(3)
    expect(await session(db, uid)).toMatchObject({ templateId: plans.silowy, label: 'Plan siłowy' })
  })

  test('an own exercise joins an empty workout in five taps and its name', async ({ page, request, cleanup }) => {
    const { uid, db } = await account(page, request, cleanup)
    const name = `Sled Push ${Date.now()}`
    await atTop(page)
    const taps = { count: 0 }
    await tap(page.getByRole('button', { name: 'Change workout' }), taps)
    const picker = page.getByRole('dialog', { name: 'Choose a workout' })
    await expect(picker.locator('.workout-picker-day').first()).toHaveText('Empty workout')
    await tap(picker.getByRole('button', { name: 'Empty workout', exact: true }), taps)
    await page.waitForURL('/workout/new', { timeout: 15_000 })
    await tap(page.getByRole('button', { name: 'Add exercise', exact: true }).first(), taps)
    await page.getByRole('textbox', { name: 'Search exercises' }).fill(name)
    await tap(page.getByRole('button', { name: `Create “${name}”` }), taps)
    const form = page.getByRole('dialog', { name: 'Add custom exercise' })
    await expect(form.getByLabel('Name')).toHaveValue(name)
    await tap(form.getByRole('button', { name: 'Add exercise', exact: true }), taps)

    await expect.poll(async () => (await session(db, uid))?.exercises.map((exercise: { name: string; exerciseSource: string }) => [exercise.name, exercise.exerciseSource])).toEqual([[name, 'user']])
    expect(taps.count).toBeLessThanOrEqual(5)
    expect(await ownExercises(db, uid)).toEqual([name])
  })

  test('an own exercise is created from the plan editor in five taps and its name', async ({ page, request, cleanup }) => {
    const { uid, db } = await account(page, request, cleanup)
    const name = `Zercher Hold ${Date.now()}`
    await atTop(page)
    const taps = { count: 0 }
    await tap(page.getByRole('navigation', { name: 'Train sections' }).getByRole('button', { name: 'Plans', exact: true }), taps)
    await tap(page.getByRole('button', { name: 'Edit plan Plan siłowy' }), taps)
    await tap(page.getByRole('button', { name: 'Add exercise', exact: true }), taps)
    await page.getByRole('textbox', { name: 'Search exercises' }).fill(name)
    await tap(page.getByRole('button', { name: `Create “${name}”` }), taps)
    await tap(page.getByRole('dialog', { name: 'Add custom exercise' }).getByRole('button', { name: 'Add exercise', exact: true }), taps)

    // The new exercise comes back chosen in the picker.
    await expect(page.getByRole('dialog', { name: 'Add exercises' }).getByRole('button', { name: 'Add 1 exercise' })).toBeVisible()
    expect(taps.count).toBeLessThanOrEqual(5)
    expect(await ownExercises(db, uid)).toEqual([name])
  })

  test('a shorter day strikes cut exercises under one line and keeps exercises apart; the plan as written has no line', async ({ page, request, cleanup }) => {
    const { uid, db } = await account(page, request, cleanup)
    await atTop(page)
    await expect(page.locator('.train-fill-row')).toHaveCount(8)
    await expect(page.locator('.train-fill-seam')).toHaveCount(0)

    await page.getByRole('region', { name: 'Start' }).getByRole('button', { name: /^~?\d+ min, Shorten$/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Shorten' })
    await sheet.getByRole('radio', { name: '30 min' }).click()
    await expect(sheet.getByRole('status')).toContainText(/\d+ of 26 sets · Same weights/)
    await expect(sheet.getByRole('group', { name: /^(Superset|Circuit)/ })).toHaveCount(0)
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toHaveCount(0)

    await expect(page.locator('.train-fill-seam')).toHaveCount(1)
    const cut = await page.locator('.train-fill-row[data-state="cut"]').count()
    expect(cut).toBeGreaterThan(0)
    await expect(page.locator('button.train-fill-row[data-state="cut"]')).toHaveCount(0)
    await expect(page.locator('button.train-fill-row')).toHaveCount(8 - cut)
    // The shortened day fits this screen without scrolling; a shorter one costs a short scroll, with kept rows at least 48 px
    // and the last row clear of the dock.
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBe(0)
    await page.setViewportSize({ width: 393, height: 760 })
    const shortened = await page.evaluate(() => {
      const scroll = document.documentElement.scrollHeight - window.innerHeight
      window.scrollTo(0, scroll)
      const rows = [...document.querySelectorAll('.train-fill-row')].map((row) => row.getBoundingClientRect())
      const kept = [...document.querySelectorAll('button.train-fill-row')].map((row) => Math.round(row.getBoundingClientRect().height))
      const hidden = Math.max(0, Math.round(rows.at(-1)!.bottom - document.querySelector('.train-dock')!.getBoundingClientRect().top))
      window.scrollTo(0, 0)
      return { scroll, shortest: Math.min(...kept), hidden }
    })
    expect(shortened.scroll).toBeLessThanOrEqual(32)
    expect(shortened.shortest).toBeGreaterThanOrEqual(48)
    expect(shortened.hidden).toBe(0)
    await page.setViewportSize({ width: 393, height: 852 })

    await page.getByRole('button', { name: 'Start Legs' }).click()
    await page.waitForURL('/workout/new', { timeout: 15_000 })
    const started = (await session(db, uid))?.exercises as { group?: string }[]
    expect(started).toHaveLength(8 - cut)
    expect(started.filter((exercise) => exercise.group)).toEqual([])
  })

  test('editing another plan leaves Train on its plan', async ({ page, request, cleanup }) => {
    const { uid, db, plans } = await account(page, request, cleanup)
    await page.goto(`/templates/${plans.ppl}/edit`)
    const planName = page.getByRole('textbox', { name: 'Name', exact: true })
    await expect(planName).toHaveValue('Push Pull Legs', { timeout: 15_000 })
    await planName.fill('Push Pull Legs 2')
    await page.locator('button[type="submit"]:visible').filter({ hasText: 'Save plan' }).click()
    await page.waitForURL('/templates', { timeout: 15_000 })
    expect((await db.doc(`templates/${plans.ppl}`).get()).get('name')).toBe('Push Pull Legs 2')

    await atTop(page)
    await expect(page.locator('.train-title')).toHaveText('Legs')
    await expect(page.locator('.train-plan-row')).toContainText('Strength block')
    expect((await db.doc(`users/${uid}`).get()).get('activePlan.templateId')).toBe(plans.strength)
  })

  test('after today\'s workout Plans stays one tap away, the week is counted once and Progress has the week\'s tiles', async ({ page, request, cleanup }) => {
    const { uid, db, plans } = await account(page, request, cleanup)
    // The page's own midnight: the workout must count as today's there.
    const finishedAt = Date.now()
    const startedAt = Math.max(await page.evaluate(() => new Date().setHours(0, 0, 0, 0)), finishedAt - 40 * 60_000)
    const sets = Array.from({ length: 4 }, () => ({ weight: 110, reps: 6, done: true }))
    await Promise.all([
      db.doc(`workouts/train-${uid}`).set({ userId: uid, sessionId: `train-${uid}`, startedAt, finishedAt, materialized: true, templateId: plans.strength, planDayId: 'day-1', label: 'Legs', exercises: [{ exerciseId: 'squat', exerciseSource: 'global', name: 'Squat', sets }] }),
      db.doc(`exerciseSessions/train-${uid}-0`).set({ userId: uid, workoutId: `train-${uid}`, startedAt, finishedAt, exerciseId: 'squat', exerciseSource: 'global', exerciseName: 'Squat', totalVolume: 2640, totalSets: 4, totalReps: 24, bestSetWeight: 110, bestSetReps: 6, muscleGroups: ['quads', 'glutes'], sets }),
    ])

    await atTop(page)
    await expect(page.getByRole('main')).toContainText('Done · 4 sets')
    await expect(page.getByRole('group', { name: 'This week' })).toContainText('1 of 3')
    expect(await weekCounts(page, '1 of 3')).toHaveLength(1)
    const taps = { count: 0 }
    await tap(page.getByRole('navigation', { name: 'Train sections' }).getByRole('button', { name: 'Plans', exact: true }), taps)
    await expect(page).toHaveURL('/templates')
    expect(taps.count).toBe(1)

    await page.goto('/progress')
    await expectAppReady(page, '/progress')
    const week = page.locator('.progress-week')
    await expect(week.getByRole('heading', { name: 'This week' })).toBeVisible()
    await expect(week.locator('dt').first()).toHaveText('Workouts')
    await expect(week.locator('dd').first()).toHaveText('1 of 3')
  })
})

test('from 1024 px the top bar has no Plans item; Train\'s row reaches Plans and Exercises, and Train stays lit', async ({ page, isMobile }) => {
  test.skip(isMobile, 'The top bar starts at 1024 px')
  await page.setViewportSize({ width: 1024, height: 852 })
  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')
  const nav = page.getByRole('navigation', { name: 'Main navigation' })
  const sections = page.getByRole('navigation', { name: 'Train sections' })
  await expect(nav.getByRole('button', { name: 'Plans', exact: true })).toHaveCount(0)
  await sections.getByRole('button', { name: 'Plans', exact: true }).click()
  await expectAppReady(page, '/templates')
  await expect(nav.locator('[aria-current="page"]')).toHaveText('Train')
  await sections.getByRole('button', { name: 'Exercises', exact: true }).click()
  await expectAppReady(page, '/exercises')
  await expect(nav.locator('[aria-current="page"]')).toHaveText('Train')
})
