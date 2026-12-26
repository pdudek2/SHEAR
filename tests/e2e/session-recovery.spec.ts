import { test, expect, type Page } from './fixtures'
import { openWorkoutDiscardDialog } from './support/accountCleanup'
import { selectSet } from './support/workoutActions'
import { expectAppReady } from './support/appReady'
import { readLocalActiveSessionRecovery, setFirestoreNetworkEnabled } from './support/firestoreBrowserBridge'
import { isExpectedFirestoreOfflineDiagnostic } from './support/offlineDiagnostics'
import {
  cleanupWorkoutLifecycleState, closeWorkoutLifecycleEmulator,
  readLifecycleActiveSession, readLifecycleClosedSession, seedLifecycleActiveSession,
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

async function editAndLeave(page: Page) {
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
}

async function lastEditSaved(page: Page) {
  const saved = await page.waitForResponse(response => response.url().includes('/documents:commit') && response.ok()
    && response.request().postData()?.includes('phase-1-recovery') === true)
  expect(await saved.finished()).toBeNull()
}

async function refuseSessionBackup(page: Page) {
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('ironlog-active-session-backup:')) throw new DOMException('Storage full', 'QuotaExceededError')
      set.call(this, key, value)
    }
  })
}

for (const storage of ['writable', 'full']) {
  test(`navigation before debounce saves the last edit with ${storage} storage`, async ({ page }, testInfo) => {
    if (storage === 'full') await refuseSessionBackup(page)
    await page.goto('/workout/new')
    await expectAppReady(page, '/workout/new')
    await selectSet(page, 1)
    await expect(page.getByLabel(repsLabel)).toHaveValue('5')
    const saved = lastEditSaved(page)
    await editAndLeave(page)
    await expect(page).toHaveURL(testInfo.project.name === 'mobile' ? '/dashboard' : '/progress')
    await saved
    expect(await serverReps()).toBe('9')
    await page.goto('/workout/new')
    await selectSet(page, 1)
    await expect(page.getByLabel(repsLabel)).toHaveValue('9')
    await expect(page.getByText('The session changed on another device.', { exact: true })).not.toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('navigation-recovered.png'), fullPage: true })
  })
}

async function holdFirstEdit(page: Page, afterCommit?: () => Promise<void>) {
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/documents:commit*', async route => {
    await held
    const response = await route.fetch()
    await afterCommit?.()
    await route.fulfill({ response })
  }, { times: 1 })

  const firstSave = page.waitForRequest('**/documents:commit*')
  await page.getByLabel(repsLabel).fill('6')
  await firstSave
  return release
}

test('a second workout tab cannot replace the last edit queued behind an older save', async ({ context, page }, testInfo) => {
  const other = await context.newPage()
  for (const tab of [other, page]) {
    await tab.goto('/workout/new')
    await expectAppReady(tab, '/workout/new')
    await selectSet(tab, 1)
    await expect(tab.getByLabel(repsLabel)).toHaveValue('5')
  }

  const release = await holdFirstEdit(page, async () => {
    await expect(other.getByLabel(repsLabel)).toHaveValue('6')
  })
  try {
    await editAndLeave(page)
    await expect(page).toHaveURL(testInfo.project.name === 'mobile' ? '/dashboard' : '/progress')
  } finally {
    release()
  }
  await expect(other.getByLabel(repsLabel)).toHaveValue('9')
  expect(await serverReps()).toBe('9')
})

test('discard uses the revision saved by this tab while the confirmation was open', async ({ page }) => {
  await page.goto('/workout/new')
  await expectAppReady(page, '/workout/new')
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('5')

  const saved = lastEditSaved(page)
  const release = await holdFirstEdit(page)
  await page.route('**/api/discard-session', async route => {
    await saved
    await route.continue()
  })
  try {
    const dialog = await openWorkoutDiscardDialog(page)
    await dialog.getByRole('button', { name: 'Discard workout', exact: true }).click()
  } finally {
    release()
  }

  await expect(page).toHaveURL('/dashboard')
  expect(await readLifecycleActiveSession()).toBeNull()
  expect(await readLifecycleClosedSession('phase-1-recovery')).toMatchObject({ outcome: 'discarded' })
})

test('the tab keeps the last set through a failed write with full storage', async ({ page, expectedBrowserDiagnostics }, testInfo) => {
  await refuseSessionBackup(page)
  await page.goto('/workout/new')
  await expectAppReady(page, '/workout/new')
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('5')

  await page.route('**/documents:commit*', async route => {
    if (!route.request().postData()?.includes('phase-1-recovery')) return route.continue()
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'Test session write refused' } }),
    })
  })
  const retry = page.getByRole('button', { name: 'Retry sync' })
  await expectedBrowserDiagnostics.allowing('workout write rejected by the fixture',
    entry => entry.kind === 'console' && (
      (entry.url?.includes('/documents:commit') === true && entry.message.includes('403'))
      || entry.message.includes('Test session write refused')
    ), async () => {
      const rejected = () => page.waitForResponse(response => response.url().includes('/documents:commit') && response.status() === 403)
      await Promise.all([rejected(), editAndLeave(page)])
      await expect(page).toHaveURL(testInfo.project.name === 'mobile' ? '/dashboard' : '/progress')
      await expect(page.getByText(/Keep this tab open and return/)).toBeVisible()
      expect(await serverReps()).toBe('5')
      await Promise.all([
        rejected(),
        page.getByRole('button', { name: /^(?:Resume workout|Return to workout)$/ }).first().click(),
      ])
      await expect(retry).toBeInViewport()
      await selectSet(page, 1)
      await expect(page.getByLabel(repsLabel)).toHaveValue('9')
      await page.screenshot({ path: testInfo.outputPath('unsaved-warning.png') })
    })
  await page.unroute('**/documents:commit*')
  await Promise.all([lastEditSaved(page), retry.click()])
  await expect(retry).toHaveCount(0)
  expect(await serverReps()).toBe('9')
})
