import { test, expect, type Page } from './fixtures'
import { deleteTemplateByName, discardActiveSession } from './support/accountCleanup'
import { expectAppReady } from './support/appReady'
import { openTemplateDraft } from './support/templateDraft'
import {
  deleteLifecycleWorkout,
  seedLifecycleWorkout,
} from './support/workoutLifecycleEmulator'

const NEXT_SESSION_TEMPLATE_NAME = '_E2E Dashboard Next Session_'
const emulatorMode = process.env.E2E_BACKEND === 'emulator'

async function openDashboard(page: Page) {
  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')
}

test.describe('Dashboard regressions', () => {
  test('keeps the 44px workout streak on history import and leaves room for sections at 320px', async ({ page, cleanup }, testInfo) => {
    test.skip(!emulatorMode, 'emulator-only deterministic fixture')
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only geometry contract')
    await page.setViewportSize({ width: 320, height: 844 })
    const sessionId = 'phase-1-5d-dashboard-hit-area'
    cleanup.add('remove dashboard hit-area workout', () => deleteLifecycleWorkout(sessionId))
    await deleteLifecycleWorkout(sessionId)
    await seedLifecycleWorkout({ sessionId, materialized: true, label: 'Phase 1 5D hit area' })
    await openDashboard(page)
    await expect(page.getByRole('navigation', { name: 'Train sections' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Workout streak/ })).toBeHidden()
    await page.getByRole('button', { name: 'Profile' }).click()
    await expectAppReady(page, '/profile')
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    await page.getByRole('link', { name: 'Import history' }).click()
    await expect(page).toHaveURL('/history/import')
    const streak = page.getByRole('button', { name: /Workout streak/ })
    await expect(streak).toBeInViewport()
    const box = await streak.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await streak.click()
    await expectAppReady(page, '/progress')
    await expect(page.getByRole('navigation', { name: 'Progress sections' })).toBeVisible()
    await expect(streak).toBeHidden()
  })

  test('renders one week summary without removed weekly surfaces', async ({ page, cleanup }) => {
    test.skip(!emulatorMode, 'emulator-only deterministic fixture')
    // A new account has no week strip, so the account gets a workout first.
    const sessionId = 'phase-1-dashboard-week-strip'
    cleanup.add('remove week-strip workout', () => deleteLifecycleWorkout(sessionId))
    await seedLifecycleWorkout({ sessionId, materialized: true, label: 'Phase 1 week strip' })
    await openDashboard(page)

    await expect(page.locator('.dashboard-metric-strip')).toHaveCount(0)
    await expect(page.locator('.dashboard-week-pulse')).toHaveCount(0)
    await expect(page.locator('.dashboard-overview-grid')).toHaveCount(0)
    await expect(page.locator('.train-days:visible')).toHaveCount(1)
  })

  test('leaves workout and plan lists to History and Plans', async ({ page, cleanup }) => {
    test.skip(!emulatorMode, 'emulator-only deterministic fixture')
    const sessionId = 'phase-1-dashboard-no-lists'
    cleanup.add('remove no-lists workout', () => deleteLifecycleWorkout(sessionId))
    await deleteLifecycleWorkout(sessionId)
    await seedLifecycleWorkout({ sessionId, materialized: true, label: 'Phase 1 no lists' })
    await openDashboard(page)

    await expect(page.getByRole('heading', { name: 'Recent workouts' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /^(Plans|Other plans)$/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^Delete workout/ })).toHaveCount(0)
  })

  test('keeps one Start and the time scale on a narrow phone', async ({ page, cleanup }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only dock contract')
    await page.setViewportSize({ width: 320, height: 844 })
    cleanup.add('discard active session', () => discardActiveSession(page))

    await discardActiveSession(page)
    await openTemplateDraft(page, {
      name: NEXT_SESSION_TEMPLATE_NAME,
      days: [{
        name: 'Upper A',
        exercises: [
          ['bench-press', 'Bench Press', 4, 8, 70],
          ['barbell-row', 'Barbell Row', 4, 8, 65],
          ['ohp', 'Overhead Press', 3, 10, 40],
          ['db-lateral-raise', 'Lateral Raise', 3, 12, 10],
          ['db-curl', 'Dumbbell Curl', 3, 10, 14],
          ['tricep-pushdown', 'Tricep Pushdown', 3, 12, 25],
        ].map(([exerciseId, name, sets, targetReps, targetWeight]) => ({
          exerciseId: String(exerciseId),
          exerciseSource: 'global' as const,
          name: String(name),
          sets: Number(sets),
          targetReps: Number(targetReps),
          targetWeight: Number(targetWeight),
        })),
      }],
    })
    await page.getByRole('button', { name: 'Save plan' }).click()
    await page.waitForURL('/templates', { timeout: 15_000 })
    cleanup.add('delete next-session template', () => deleteTemplateByName(page, NEXT_SESSION_TEMPLATE_NAME))

    await openDashboard(page)
    const dock = page.getByRole('region', { name: 'Start' })
    await expect(dock).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('button', { name: /^Start / })).toHaveCount(1)
    await expect(page.getByRole('button', { name: /rough day/i })).toHaveCount(0)
    await page.getByRole('button', { name: 'Select 30 minutes' }).click()
    await expect(page.locator('.today-count')).toContainText('of 20 sets')
    await expect(page.getByRole('button', { name: /^Start / })).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    await expect(page.getByRole('button', { name: 'Edit 30 minutes' })).toHaveAttribute('aria-pressed', 'true')
    await dock.getByRole('button', { name: /^Start / }).click()
    await expect(page).toHaveURL('/workout/new', { timeout: 15_000 })
    await expect(page.getByText('Bench Press', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  })

})
