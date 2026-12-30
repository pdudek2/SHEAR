import { test, expect, type ExpectedBrowserDiagnostics, type Page } from './fixtures'
import { openWorkoutDiscardDialog } from './support/accountCleanup'
import { expectFullyInViewport, restoreVisualViewportHeight, setVisualViewportBottomInset } from './support/workoutViewport'
import { selectSet } from './support/workoutActions'
import { expectAppReady } from './support/appReady'
import { readLocalActiveSessionRecovery, setFirestoreNetworkEnabled } from './support/firestoreBrowserBridge'
import { isExpectedFirestoreOfflineDiagnostic } from './support/offlineDiagnostics'
import {
  cleanupWorkoutLifecycleState, closeWorkoutLifecycleEmulator,
  readLifecycleActiveSession, readLifecycleClosedSession, readLifecycleWorkout, seedLifecycleActiveSession,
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
  let releaseSummary!: () => void
  const summary = new Promise<void>(resolve => { releaseSummary = resolve })
  let confirmRequest!: () => void
  const requested = new Promise<void>(resolve => { confirmRequest = resolve })
  await page.route(/\/(?:src\/pages\/WorkoutDetailPage\.tsx|assets\/WorkoutDetailPage-[\w-]+\.js)(?:\?.*)?$/, async route => {
    confirmRequest()
    await summary
    await route.continue()
  })
  try {
    const [nextView] = await Promise.all([
      page.evaluate(() => new Promise<string>(resolve => {
        const observer = new MutationObserver(() => {
          const view = document.querySelector('#workout-session-entry-title, [data-recap]')
          if (!view) return
          observer.disconnect()
          resolve(view.hasAttribute('data-recap') ? 'summary' : 'new workout')
        })
        observer.observe(document.body, { childList: true, subtree: true })
      })),
      page.getByRole('button', { name: 'Finish', exact: true }).click(),
    ])
    expect(nextView).toBe('summary')
    await expect(page).toHaveURL(/\/workout\/phase-1-recovery$/)
    await requested
    await expect(page.locator('[data-recap="loading"]').getByRole('status')).toBeVisible()
  } finally {
    releaseSummary()
  }
  await expect(page.getByRole('heading', { name: 'Workout saved' })).toBeVisible()
  expect(await readLifecycleActiveSession()).toBeNull()
})

test('finish without a network says so in view and finishes once it is back', async ({ page, context, expectedBrowserDiagnostics }, testInfo) => {
  await page.goto('/workout/new')
  await expectAppReady(page, '/workout/new')
  const mobile = testInfo.project.name === 'mobile'
  if (mobile) {
    await page.setViewportSize({ width: 360, height: 640 })
    await withRejectedSave(page, expectedBrowserDiagnostics, async () => {
      const addSet = page.getByRole('button', { name: 'Add set' })
      for (let set = 2; set <= 6; set++) await addSet.click()
      await selectSet(page, 6)
      await expect(page.getByRole('button', { name: 'Retry sync' })).toBeVisible()
    })
  }
  async function finish() {
    await page.getByRole('button', { name: 'Finish', exact: true }).click()
    if (mobile) await page.getByRole('button', { name: 'Save 1 set and finish' }).click()
  }

  await expectedBrowserDiagnostics.during('intentional offline finish', isExpectedFirestoreOfflineDiagnostic, async () => {
    await context.setOffline(true)
    try {
      await page.getByRole('button', { name: 'Finish', exact: true }).click()
      const sheet = page.getByRole('dialog', { name: /^Finish / })
      const warning = sheet.getByRole('alert')
      await expect(warning).toContainText('No connection')
      await expect(warning).toBeInViewport({ ratio: 1 })
      await expect(sheet.getByRole('button', { name: 'Save 1 set and finish' })).toBeDisabled()
      const keep = sheet.getByRole('button', { name: 'Keep training' })
      await expect(keep).toBeFocused()
      await page.screenshot({ path: testInfo.outputPath('finish-offline.png'), scale: 'css' })
      expect(await readLifecycleActiveSession()).not.toBeNull()
      await keep.click()
      await expect(sheet).toHaveCount(0)
      if (mobile) {
        const reps = page.getByLabel('Reps, Phase 1 Bench Press, set 6')
        await reps.focus()
        await setVisualViewportBottomInset(page, 310)
        await expectFullyInViewport(page, page.locator('.workout-set-row[data-current]'), 'Editing after a failed Finish')
        await reps.blur()
        await restoreVisualViewportHeight(page)
      }
    } finally {
      await context.setOffline(false)
    }
  })
  await finish()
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
    await expectAppReady(page, testInfo.project.name === 'mobile' ? '/dashboard' : '/progress')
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

test('an interrupted finish cannot overwrite a set edited in another tab', async ({ context, page }) => {
  const interrupted = await context.newPage()
  for (const tab of [page, interrupted]) {
    await tab.goto('/workout/new')
    await expectAppReady(tab, '/workout/new')
  }
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('5')

  // The tab stopped after storing Finish, before the transaction that prepares its revision.
  expect((await readLocalActiveSessionRecovery(interrupted)).reps).toBe('5')
  const closureKey = await interrupted.evaluate(() => {
    const uid = window.__ironlogEmulatorTestBridge!.readAuthenticatedUid()
    const { session } = JSON.parse(localStorage.getItem(`ironlog-active-session-backup:${uid}`)!)
    const key = `ironlog:workout-closure:${uid}`
    localStorage.setItem(key, JSON.stringify({ uid, intent: { action: 'finish', session, createdAt: Date.now() } }))
    return key
  })
  await interrupted.close()

  await Promise.all([lastEditSaved(page), page.getByLabel(repsLabel).fill('9')])
  expect(await serverReps()).toBe('9')
  expect((await readLocalActiveSessionRecovery(page)).reps).toBe('9')

  const prepared: string[] = []
  await page.route('**/api/finalize-workout', async route => {
    const intent = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).intent, closureKey)
    expect.soft(intent.sessionRevision).toBe(route.request().postDataJSON().sessionRevision)
    prepared.push(intent.session.exercises[0].sets[0].reps)
    await route.continue()
  })
  await page.reload()
  const finish = page.getByRole('button', { name: /^(?:Finish|Try again)$/, disabled: false })
  await expect(finish).toBeVisible()
  const backup = await readLocalActiveSessionRecovery(page)
  await finish.click()
  await expect(page).toHaveURL('/workout/phase-1-recovery')
  const workout = await readLifecycleWorkout('phase-1-recovery')
  expect({ backup: backup.reps, prepared, saved: workout?.exercises[0].sets[0].reps })
    .toEqual({ backup: '9', prepared: ['9'], saved: 9 })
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

async function withRejectedSave(
  page: Page,
  expectedBrowserDiagnostics: ExpectedBrowserDiagnostics,
  action: (rejected: () => Promise<unknown>) => Promise<void>,
) {
  await page.route('**/documents:commit*', async route => {
    if (!route.request().postData()?.includes('phase-1-recovery')) return route.continue()
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', message: 'Test session write refused' } }),
    })
  })
  await expectedBrowserDiagnostics.allowing('workout write rejected by the fixture',
    entry => entry.kind === 'console' && (
      (entry.url?.includes('/documents:commit') === true && entry.message.includes('403'))
      || entry.message.includes('Test session write refused')
    ), async () => {
      const rejected = () => page.waitForResponse(response => response.url().includes('/documents:commit') && response.status() === 403)
      await action(rejected)
    })
  await page.unroute('**/documents:commit*')
}

test('the tab keeps the last set through a failed write with full storage', async ({ page, browserName, expectedBrowserDiagnostics }, testInfo) => {
  await refuseSessionBackup(page)
  await page.goto('/workout/new')
  await expectAppReady(page, '/workout/new')
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('5')

  const retry = page.getByRole('button', { name: 'Retry sync' })
  await withRejectedSave(page, expectedBrowserDiagnostics, async rejected => {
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
    await expect(page.getByText(/Keep this tab open and return/)).toBeHidden()
    await page.screenshot({ path: testInfo.outputPath('unsaved-warning.png'), scale: 'css' })
    if (testInfo.project.name === 'mobile') {
      const warning = page.getByRole('alert').filter({ has: retry })
      const spoken = await warning.ariaSnapshot()
      const row = page.locator('.workout-set-row[data-current]')
      const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null
      const bottom = cdp ? 21 : 0
      for (const [width, height, side] of [[568, 320, 0], [844, 390, cdp ? 47 : 0]]) {
        await cdp?.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom, left: side, right: side } })
        await page.setViewportSize({ width, height })
        await setVisualViewportBottomInset(page, 0)
        await expectFullyInViewport(page, row, 'Local edit in landscape')
        const action = await page.locator('.workout-set-panel-action').boundingBox()
        expect(action!.y + action!.height).toBeLessThanOrEqual(height - bottom)
        expect(action!.x).toBeGreaterThanOrEqual(side)
        expect(action!.x + action!.width).toBeLessThanOrEqual(width - side)
      }
      await cdp?.detach()
      await page.setViewportSize({ width: 360, height: 640 })
      await page.getByLabel(repsLabel).focus()
      await setVisualViewportBottomInset(page, 340)
      await expect(retry).toBeInViewport({ ratio: 1 })
      await expectFullyInViewport(page, row, 'Local edit during a failed write')
      expect(await warning.ariaSnapshot()).toBe(spoken)
      await restoreVisualViewportHeight(page)
    }
  })
  await Promise.all([lastEditSaved(page), retry.click()])
  await expect(retry).toHaveCount(0)
  expect(await serverReps()).toBe('9')
})

test('a set left on this device can be reviewed after another device finishes the workout', async ({
  page, context, observedContextFactory, expectedBrowserDiagnostics,
}, testInfo) => {
  const otherContext = await observedContextFactory.newContext({ storageState: await context.storageState() })
  const other = await otherContext.newPage()
  for (const tab of [other, page]) {
    await tab.goto('/workout/new')
    await expectAppReady(tab, '/workout/new')
  }
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('5')
  await withRejectedSave(page, expectedBrowserDiagnostics, async rejected => {
    await Promise.all([rejected(), editAndLeave(page)])
    const path = testInfo.project.name === 'mobile' ? '/dashboard' : '/progress'
    await expectAppReady(page, path)
    expect(await serverReps()).toBe('5')
  })

  await other.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(other).toHaveURL('/workout/phase-1-recovery')
  const review = page.getByRole('button', { name: 'Review local changes' }).first()
  await expect(review).toBeVisible()
  await page.reload()
  await review.click()
  const localSet = page.getByText('1. 80 kg × 9', { exact: true })
  await expect(localSet).toBeVisible()
  await expect(page.getByRole('button', { name: 'Finish', exact: true })).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('local-workout.png'), scale: 'css' })

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { document.body.dataset.copied = text } },
    })
  })
  await page.getByRole('button', { name: 'Copy workout' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-copied', /Phase 1 Bench Press\n1\. 80 kg × 9 · Logged/)

  const latest = page.getByRole('button', { name: 'Use latest' })
  await latest.click()
  await page.getByRole('button', { name: 'Keep local edits' }).click()
  await expect(localSet).toBeVisible()
  await seedLifecycleActiveSession({ sessionId: 'phase-1-next', label: 'Phase 1 next', reps: '12' })
  await latest.click()
  await page.getByRole('button', { name: 'Discard local edits' }).click()
  await selectSet(page, 1)
  await expect(page.getByLabel(repsLabel)).toHaveValue('12')
  expect(await serverReps()).toBe('12')
  expect((await readLifecycleWorkout('phase-1-recovery'))?.exercises[0].sets[0].reps).toBe(5)
})
