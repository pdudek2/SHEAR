import { test, expect } from './fixtures'
import {
  cleanupExerciseDetailEmulatorState,
  closeProgressEmulator,
  PROGRESS_DETAIL_EXERCISE_ID,
  seedExerciseDetailEmulatorState,
} from './support/progressEmulator'

const emulatorMode = process.env.E2E_BACKEND === 'emulator'

test.describe('Exercise detail analytics', () => {
  test.beforeEach(async ({ cleanup }) => {
    if (!emulatorMode) return

    cleanup.add('remove Phase 7 exercise detail state', cleanupExerciseDetailEmulatorState)
    await cleanupExerciseDetailEmulatorState()
    await seedExerciseDetailEmulatorState()
  })

  test.afterAll(async () => {
    if (emulatorMode) await closeProgressEmulator()
  })

  test('charts weight and volume readably on desktop and mobile', async ({ page }, testInfo) => {
    test.skip(!emulatorMode, 'emulator-only deterministic fixture')

    const widths = testInfo.project.name === 'mobile' ? [320, 393] : [1440]
    for (const width of widths) {
      await page.setViewportSize({ width, height: testInfo.project.name === 'mobile' ? 844 : 900 })
      await page.goto(`/exercises/user/${PROGRESS_DETAIL_EXERCISE_ID}`)
      await expect(page.getByRole('heading', { name: 'Phase 7 Volume Detail' })).toBeVisible({ timeout: 15_000 })

      const trend = page.locator('.lib-detail .lift-detail')
      const measure = trend.getByRole('group', { name: 'Chart measure' })
      const chart = trend.locator('.lift-line')
      await expect(measure.getByRole('button', { name: 'Weight' })).toHaveAttribute('aria-pressed', 'true')
      await expect(trend.locator('.lift-value h2')).toHaveText(/120 kg × 5/)
      await expect(trend.locator('.lift-value > small')).toHaveText(/^\+30 kg since /)
      await expect(chart).toHaveAttribute('aria-label', '90, 140, 120')
      await measure.getByRole('button', { name: 'Volume' }).click()
      await expect(trend.locator('.lift-value h2')).toHaveText(/1,200 kg/)
      await expect(trend.locator('.lift-value > small')).toHaveText(/^\+300 kg since /)
      await expect(chart).toHaveAttribute('aria-label', '900, 1400, 1200')
      await expect(trend.locator('.lift-session').first()).toContainText('1,200 kg')
      const chartBox = await chart.boundingBox()
      expect(chartBox, `expected chart geometry at ${width}px`).not.toBeNull()
      expect(chartBox!.height).toBeGreaterThanOrEqual((width - 40) * 0.37 > 128 ? 128 : (width - 40) * 0.37)
      expect(chartBox!.x).toBeGreaterThanOrEqual(0)
      expect(chartBox!.x + chartBox!.width).toBeLessThanOrEqual(width + 1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    }
  })
})
