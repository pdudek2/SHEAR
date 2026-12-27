import { test, expect, type Locator, type Page } from './fixtures'
import { isExpectedFirestoreOfflineDiagnostic } from './support/offlineDiagnostics'
import {
  cleanupExerciseDetailEmulatorState,
  cleanupProgressEmulatorState,
  closeProgressEmulator,
  seedEarlierProgressSessions,
  seedExerciseDetailEmulatorState,
  seedProgressEmulatorState,
} from './support/progressEmulator'

const progressHeading = (page: Page) => page.getByRole('heading', { name: 'Progress', exact: true })
const emulatorMode = process.env.E2E_BACKEND === 'emulator'

async function useHistoricalSessionClock(
  page: Page,
  fixedNowIso = '2026-04-07T12:00:00.000Z',
): Promise<void> {
  await page.addInitScript(`
    const NativeDate = Date
    const fixedNow = new NativeDate('${fixedNowIso}').valueOf()

    class FixedDate extends NativeDate {
      constructor(...args) {
        super(...(args.length ? args : [fixedNow]))
      }

      static now() {
        return fixedNow
      }
    }

    window.Date = FixedDate
  `)
}

async function gotoProgressReady(page: Page): Promise<void> {
  await page.goto('/progress')
  await expect(page).toHaveURL('/progress')
  await expect(progressHeading(page)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('progress-page')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 })
}

async function expectNoHorizontalOverflow(locator: Locator, viewportWidth: number): Promise<void> {
  const box = await locator.boundingBox()

  expect(box, 'expected a visible element for geometry verification').not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewportWidth + 1)
}

test.describe('Progress analytics', () => {
  test.beforeEach(async ({ cleanup }) => {
    if (!emulatorMode) return

    cleanup.add('remove Phase 7 progress state', cleanupProgressEmulatorState)
    await cleanupProgressEmulatorState()
    await seedProgressEmulatorState()
  })

  test.afterAll(async () => {
    if (emulatorMode) await closeProgressEmulator()
  })

  test('loads a stable analytics board with all exercises and no records list', async ({ page }) => {
    await useHistoricalSessionClock(page)
    await gotoProgressReady(page)

    await expect(page.locator('.result-hero')).toBeVisible()
    await expect(page.getByRole('region', { name: 'All exercises' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Exercises', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'All-time records' })).toHaveCount(0)
    await expect(page.getByRole('combobox', { name: 'Chart exercise' })).toHaveCount(0)
    await page.screenshot({ path: 'test-results/progress-loaded.png', fullPage: true })
  })

  test('switches ranges locally while offline without remounting the board', async ({
    page,
    expectedBrowserDiagnostics,
  }) => {
    if (emulatorMode) await useHistoricalSessionClock(page, '2026-04-30T12:00:00.000Z')
    await gotoProgressReady(page)

    const count = page.locator('.progress-hero-count')
    if (emulatorMode) await expect(count).toHaveText('7')
    const progressPage = page.getByTestId('progress-page')
    const board = page.locator('.result-hero')
    const boardHandle = await board.elementHandle()
    const button30 = page.getByRole('button', { name: '30 days' })
    const button90 = page.getByRole('button', { name: '90 days' })
    const fullPageError = page.getByText('Could not load data', { exact: true })

    expect(boardHandle).not.toBeNull()

    await expectedBrowserDiagnostics.allowing(
      'intentional offline progress range switch',
      isExpectedFirestoreOfflineDiagnostic,
      async () => {
        await page.context().setOffline(true)
        try {
          expect(await page.evaluate(() => navigator.onLine)).toBe(false)
          await button90.click()
          await button30.click()
          await expect(button30).toHaveAttribute('aria-expanded', 'false')
          if (emulatorMode) await expect(count).toHaveText('3')
          await expect(progressHeading(page)).toBeVisible()
          await expect(board).toBeVisible()
          await expect(progressPage).toHaveAttribute('aria-busy', 'false')
          await expect(fullPageError).toHaveCount(0)
          expect(await boardHandle!.evaluate((node) => node.isConnected)).toBe(true)

          await button30.click()
          await button90.click()
          await expect(button90).toHaveAttribute('aria-expanded', 'false')
          if (emulatorMode) await expect(count).toHaveText('7')
          await expect(progressHeading(page)).toBeVisible()
          await expect(board).toBeVisible()
          await expect(progressPage).toHaveAttribute('aria-busy', 'false')
          await expect(fullPageError).toHaveCount(0)
          expect(await boardHandle!.evaluate((node) => node.isConnected)).toBe(true)
        } finally {
          await page.context().setOffline(false)
          expect(await page.evaluate(() => navigator.onLine)).toBe(true)
        }
      },
    )
  })

  test('keeps exercise rows readable without hover and opens the exercise page from a row', async ({ page, cleanup }) => {
    cleanup.add('remove Phase 7 exercise detail state', cleanupExerciseDetailEmulatorState)
    await seedExerciseDetailEmulatorState()
    await gotoProgressReady(page)

    await page.getByRole('button', { name: 'Exercises', exact: true }).click()
    const exercises = page.locator('.progress-exercises')
    await exercises.scrollIntoViewIfNeeded()

    const viewport = page.viewportSize()
    expect(viewport).not.toBeNull()

    const rows = exercises.locator('.progress-exercise-row')
    expect(await rows.count()).toBeGreaterThan(0)
    for (let index = 0; index < await rows.count(); index += 1) {
      await expectNoHorizontalOverflow(rows.nth(index), viewport!.width)
    }

    await page.getByRole('button', { name: '90 days' }).click()
    await page.getByRole('button', { name: '30 days' }).click()
    await page.getByRole('button', { name: 'Recent' }).click()
    await page.getByRole('button', { name: 'A–Z' }).click()
    await page.getByLabel('Find exercise').fill('Volume')
    const lift = exercises.getByRole('button', { name: /Phase 7 Volume Detail/ })
    await lift.scrollIntoViewIfNeeded()
    const position = await page.evaluate(() => window.scrollY)
    await lift.click()
    await expect(page.getByRole('button', { name: 'Add to plan' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Phase 7 Volume Detail' })).toBeVisible()
    await expect(page.locator('.lift-graph')).toBeVisible()
    const nav = page.getByRole('navigation', { name: viewport!.width >= 1024 ? 'Main navigation' : 'Bottom navigation' })
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)
    await expect(nav.getByRole('button', { name: 'Progress', exact: true })).toHaveAttribute('aria-current', 'page')

    await page.goBack()
    await expect(lift).toBeVisible()
    await expect(page.getByLabel('Find exercise')).toHaveValue('Volume')
    await expect(page.getByRole('button', { name: 'A–Z' })).toBeVisible()
    await expect(page.getByRole('button', { name: '30 days' })).toBeVisible()
    expect(await page.evaluate(() => window.scrollY)).toBe(position)
    await expect(page).toHaveURL('/progress')
  })

  test('distinguishes an empty range and keeps tied sessions when expanding to a year', async ({ page, cleanup }) => {
    await useHistoricalSessionClock(page, '2026-08-17T12:00:00.000Z')
    await gotoProgressReady(page)

    await expect(page.getByRole('status').filter({ hasText: 'No workouts in this date range' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'All exercises' })).toHaveCount(0)
    if (!emulatorMode) return

    await seedEarlierProgressSessions(cleanup)
    await page.getByRole('button', { name: 'Show year' }).click()
    await expect(page.getByTestId('progress-page')).toHaveAttribute('aria-busy', 'false')
    await expect(page.getByRole('region', { name: 'All exercises' })).toBeVisible()
    await page.getByRole('button', { name: 'Exercises', exact: true }).click()
    await expect(page.getByRole('button', { name: /Earlier press/ })).toContainText('50 sessions')
  })

  test('mobile content fits without overflow and clears the bottom navigation', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) >= 1024, 'Mobile geometry is covered by the mobile project.')

    await useHistoricalSessionClock(page)

    for (const width of [320, 393]) {
      await page.setViewportSize({ width, height: 844 })
      await gotoProgressReady(page)

      const bottomNavigation = page.locator('.bottom-nav')
      await expect(bottomNavigation).toBeVisible()
      const bottomNavigationBox = await bottomNavigation.boundingBox()
      expect(bottomNavigationBox).not.toBeNull()

      await page.getByRole('button', { name: 'Exercises', exact: true }).click()
      const exercises = page.locator('.progress-exercises')
      await exercises.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      const exercisesBox = await exercises.boundingBox()
      expect(exercisesBox, 'expected a visible section for mobile clearance verification').not.toBeNull()
      expect(exercisesBox!.y + exercisesBox!.height).toBeLessThanOrEqual(bottomNavigationBox!.y + 1)
      await expectNoHorizontalOverflow(exercises, width)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    }

    await page.screenshot({ path: 'test-results/progress-mobile.png', fullPage: true })
  })
})
