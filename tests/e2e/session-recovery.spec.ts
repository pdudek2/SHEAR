import { test, expect } from './fixtures'
import { selectSet } from './support/workoutActions'
import { expectAppReady } from './support/appReady'
import { readCachedActiveSessionWrite, readLocalActiveSessionRecovery, setFirestoreNetworkEnabled } from './support/firestoreBrowserBridge'
import { isExpectedFirestoreOfflineDiagnostic } from './support/offlineDiagnostics'
import {
  cleanupWorkoutLifecycleState, closeWorkoutLifecycleEmulator,
  readLifecycleActiveSession, seedLifecycleActiveSession,
} from './support/workoutLifecycleEmulator'

const repsLabel = 'Reps, Phase 1 Bench Press, set 1'
const serverReps = async () => (await readLifecycleActiveSession())?.exercises?.[0]?.sets?.[0]?.reps

test.afterAll(closeWorkoutLifecycleEmulator)
test.beforeEach(async ({ cleanup }) => {
  cleanup.add('remove session recovery fixture', cleanupWorkoutLifecycleState)
  await cleanupWorkoutLifecycleState()
  await seedLifecycleActiveSession({ sessionId: 'phase-1-recovery', label: 'Phase 1 recovery' })
})

test('offline edit survives a full reload through Dashboard and can finish', async ({ page, expectedBrowserDiagnostics }, testInfo) => {
  await page.goto('/workout/new')
  await expectAppReady(page, '/workout/new')
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('5')
  await expectedBrowserDiagnostics.during('intentional offline recovery', isExpectedFirestoreOfflineDiagnostic, async () => {
    await setFirestoreNetworkEnabled(page, false)
    await page.getByLabel(repsLabel).fill('7')
    await expect.poll(async () => (await readLocalActiveSessionRecovery(page)).reps).toBe('7')
    expect(await serverReps()).toBe('5')
    // A document navigation destroys Zustand and pending JS writes; Firebase starts online again.
    await page.goto('/dashboard')
    await expectAppReady(page, '/dashboard')
  })
  // Desktop reaches TopNav first; below lg that button is hidden and Train's dock carries it.
  await page.getByRole('button', { name: /^(?:Resume workout|Return to workout)$/ }).first().click()
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('7')
  await expect.poll(serverReps, { timeout: 20_000 }).toBe('7')
  await expect(page.getByText('The session changed on another device.', { exact: true })).not.toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('recovered-session.png'), fullPage: true })
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(page).toHaveURL(/\/workout\/phase-1-recovery$/)
  await expect(page.getByRole('heading', { name: 'Workout saved' })).toBeVisible()
  expect(await readLifecycleActiveSession()).toBeNull()
})

test('finish without a network says so in view and finishes once it is back', async ({ page, context, expectedBrowserDiagnostics }, testInfo) => {
  await page.goto('/workout/new')
  await expectAppReady(page, '/workout/new')
  await expectedBrowserDiagnostics.during('intentional offline finish', isExpectedFirestoreOfflineDiagnostic, async () => {
    await context.setOffline(true)
    try {
      await page.getByRole('button', { name: 'Finish', exact: true }).click()
      await expect(page.getByRole('alert').filter({ hasText: 'Could not finish the workout.' })).toBeInViewport()
      await page.screenshot({ path: testInfo.outputPath('finish-offline.png') })
      expect(await readLifecycleActiveSession()).not.toBeNull()
    } finally {
      await context.setOffline(false)
    }
  })
  await page.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(page).toHaveURL(/\/workout\/phase-1-recovery$/, { timeout: 30_000 })
  expect(await readLifecycleActiveSession()).toBeNull()
})

test('navigation before debounce saves the last edit and resumes without a false conflict', async ({ page }, testInfo) => {
  await page.goto('/workout/new')
  await expectAppReady(page, '/workout/new')
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('5')
  // Dispatch the edit and normal client navigation in one browser task, below the 400ms debounce.
  await page.evaluate((label) => {
    const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '9')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    // The mobile bar is inert here, so mobile leaves through Minimize and desktop through TopNav.
    const leave = [...document.querySelectorAll<HTMLButtonElement>('nav:not([inert]) button, button[aria-label="Back to Train"]')]
      .find((element) => (element.getAttribute('aria-label') === 'Back to Train' || element.textContent?.trim() === 'Progress')
        && element.getBoundingClientRect().width > 0)!
    leave.click()
  }, repsLabel)
  await expect(page).toHaveURL(testInfo.project.name === 'mobile' ? '/dashboard' : '/progress')
  await expect.poll(serverReps, { timeout: 20_000 }).toBe('9')
  // The server can hold the write before the browser hears back; leaving then would abort the commit.
  await expect.poll(() => readCachedActiveSessionWrite(page)).toMatchObject({ hasPendingWrites: false })
  await page.goto('/workout/new')
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('9')
  await expect(page.getByText('The session changed on another device.', { exact: true })).not.toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('navigation-recovered.png'), fullPage: true })
})
