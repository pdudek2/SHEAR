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

      const trend = page.locator('.exercise-trend')
      const measure = trend.getByRole('group', { name: 'Chart measure' })
      await expect(measure.getByRole('button', { name: 'Weight' })).toHaveAttribute('aria-pressed', 'true')
      await expect(trend.getByRole('heading', { name: 'Latest 120 kg' })).toBeVisible()
      await expect(trend.locator('.exercise-detail-panel-head p')).toHaveText(/^\+30 kg since .+ · max 140 kg$/)
      await measure.getByRole('button', { name: 'Volume' }).click()
      await expect(trend.getByRole('heading', { name: 'Latest 1,200 kg' })).toBeVisible()
      await expect(trend.locator('.exercise-detail-panel-head p')).toHaveText(/^\+300 kg since .+ · max 1,400 kg$/)

      const chart = trend.locator('.progress-chart-frame')
      await expect(chart).toHaveAttribute('role', 'img')
      await expect(chart).toHaveAttribute('aria-label', 'volume over 3 sessions, latest 1,200 kg')
      const chartBox = await chart.boundingBox()
      expect(chartBox, `expected chart geometry at ${width}px`).not.toBeNull()
      expect(chartBox!.height).toBeGreaterThanOrEqual(128)
      expect(chartBox!.x).toBeGreaterThanOrEqual(0)
      expect(chartBox!.x + chartBox!.width).toBeLessThanOrEqual(width + 1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    }
  })
})
