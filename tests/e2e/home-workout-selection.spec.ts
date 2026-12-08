import { test, expect } from './fixtures'
import { getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { deleteTemplateByName, discardActiveSession } from './support/accountCleanup'
import { expectAppReady } from './support/appReady'

const TEMPLATE_NAME = '_E2E Home Workout Choice_'

// Another spec may have saved today's readiness on this account; Home then shows the readiness card
// instead of the planned workout these tests select from.
async function clearReadiness(adminApp: ReturnType<typeof initializeApp>, uid: string) {
  const entries = await getFirestore(adminApp).collection('readiness').where('userId', '==', uid).get()
  await Promise.all(entries.docs.map((entry) => entry.ref.delete()))
}

const draft = {
  name: TEMPLATE_NAME,
  days: [
    {
      name: 'Upper first',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global' as const,
        name: 'Bench Press',
        sets: 3,
        targetReps: 8,
        targetWeight: 60,
      }],
    },
    {
      name: 'Pull second',
      exercises: [{
        exerciseId: 'barbell-row',
        exerciseSource: 'global' as const,
        name: 'Barbell Row',
        sets: 3,
        targetReps: 8,
        targetWeight: 50,
      }],
    },
  ],
}

test('Home changes the selected day without launching and then starts that exact day', async ({ page, cleanup }) => {
  cleanup.add('delete Home workout choice template', () => deleteTemplateByName(page, TEMPLATE_NAME))
  cleanup.add('discard active session', () => discardActiveSession(page))
  await discardActiveSession(page)

  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')
  const uid = await page.evaluate(async () => {
    const firebaseModule = '/src/lib/firebase.ts'
    const { auth } = await import(/* @vite-ignore */ firebaseModule) as typeof import('../../src/lib/firebase')
    if (!auth.currentUser) throw new Error('Missing authenticated user')
    return auth.currentUser.uid
  })
  const adminApp = getApps().find((app) => app.name === 'home-workout-selection')
    ?? initializeApp({ projectId: 'demo-ironlog' }, 'home-workout-selection')
  await clearReadiness(adminApp, uid)
  const now = Date.now()
  await getFirestore(adminApp).collection('templates').add({
    ...draft,
    userId: uid,
    createdAt: now,
    updatedAt: now,
  })
  await page.reload()
  await expectAppReady(page, '/dashboard')
  await expect(page.getByText('Upper first', { exact: true }).first()).toBeVisible({ timeout: 15_000 })

  const changeWorkout = page.getByRole('button', { name: 'Change workout' })
  // Change's text ends where the list's chevrons do, while its 44 px tap area still reaches the edge.
  const change = (await changeWorkout.boundingBox())!
  const row = (await page.locator('.train-fill-row').first().boundingBox())!
  const chevron = (await page.locator('.train-fill-row svg path').first().boundingBox())!
  const [fontSize, paddingRight] = await changeWorkout.evaluate((button) => [getComputedStyle(button).fontSize, parseFloat(getComputedStyle(button).paddingRight)] as const)
  expect(fontSize).toBe('16px')
  expect(change.height).toBeGreaterThanOrEqual(44)
  expect(Math.abs(change.x + change.width - (row.x + row.width))).toBeLessThan(1)
  expect(Math.abs(change.x + change.width - paddingRight - (chevron.x + chevron.width))).toBeLessThan(1)
  await changeWorkout.click()
  const picker = page.getByRole('dialog', { name: 'Choose a workout' })
  await picker.getByRole('button', { name: 'Close workout picker' }).click()
  await expect(page.getByText('Upper first', { exact: true }).first()).toBeVisible()

  // A row tap chooses the day and closes the picker.
  await changeWorkout.click()
  await picker.getByRole('button', { name: `Select Pull second from plan ${TEMPLATE_NAME}` }).click()
  await expect(picker).toHaveCount(0)
  await expect(page.getByText('Pull second', { exact: true }).first()).toBeVisible()

  await page.getByRole('button', { name: 'Start Pull second' }).click()
  await expect(page).toHaveURL('/workout/new', { timeout: 15_000 })
  await expect(page.getByRole('region', { name: 'Active session: Pull second' })).toBeVisible()
  await expect(page.getByText('Barbell Row', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Bench Press', { exact: true })).toHaveCount(0)
})

test('Home rejects a plan deleted after its selection loaded', async ({ page, cleanup }, testInfo) => {
  cleanup.add('delete stale Home workout choice template', () => deleteTemplateByName(page, `${TEMPLATE_NAME} stale`))
  cleanup.add('discard active session', () => discardActiveSession(page))
  await discardActiveSession(page)

  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')
  const uid = await page.evaluate(async () => {
    const firebaseModule = '/src/lib/firebase.ts'
    const { auth } = await import(/* @vite-ignore */ firebaseModule) as typeof import('../../src/lib/firebase')
    if (!auth.currentUser) throw new Error('Missing authenticated user')
    return auth.currentUser.uid
  })
  const adminApp = getApps().find((app) => app.name === 'home-workout-selection')
    ?? initializeApp({ projectId: 'demo-ironlog' }, 'home-workout-selection')
  await clearReadiness(adminApp, uid)
  const now = Date.now()
  const templateRef = await getFirestore(adminApp).collection('templates').add({
    ...draft,
    name: `${TEMPLATE_NAME} stale`,
    userId: uid,
    createdAt: now,
    updatedAt: now,
  })
  await page.reload()
  await expectAppReady(page, '/dashboard')
  await expect(page.getByText('Upper first', { exact: true }).first()).toBeVisible({ timeout: 15_000 })

  await templateRef.delete()
  await page.getByRole('button', { name: 'Start Upper first' }).click()

  await expect(page).toHaveURL('/dashboard')
  await expect(page.getByText('Workout no longer available', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start Upper first' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Start empty workout' })).toBeVisible()
  await page.screenshot({ path: `output/home-plans/deleted-target-${testInfo.project.name}.png` })
})
