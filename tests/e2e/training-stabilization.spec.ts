import { test, expect, type Page } from './fixtures'
import { selectSet } from './support/workoutActions'
import { expectAppReady } from './support/appReady'
import {
  cleanupWorkoutLifecycleState,
  closeWorkoutLifecycleEmulator,
  readLifecycleActiveSession,
  readLifecycleExerciseSessions,
  readLifecycleWorkout,
  seedLifecycleActiveSession,
  seedLifecycleWorkout,
} from './support/workoutLifecycleEmulator'
import {
  cleanupExerciseDetailEmulatorState,
  cleanupProgressEmulatorState,
  closeProgressEmulator,
  PROGRESS_DETAIL_EXERCISE_ID,
  seedExerciseDetailEmulatorState,
  seedProgressEmulatorState,
} from './support/progressEmulator'

async function countFocusEvents(page: Page, durationMs = 1_000): Promise<number> {
  return page.evaluate((duration) => new Promise<number>((resolve) => {
    let count = 0
    const onFocusIn = () => { count += 1 }
    document.addEventListener('focusin', onFocusIn)
    window.setTimeout(() => {
      document.removeEventListener('focusin', onFocusIn)
      resolve(count)
    }, duration)
  }), durationMs)
}

async function setProfileUnits(page: Page, units: 'kg' | 'lbs'): Promise<void> {
  await page.goto('/profile')
  await expectAppReady(page, '/profile')
  const choice = page.getByRole('button', { name: units, exact: true })
  await choice.click()
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  const save = page.getByRole('button', { name: 'Save changes' })
  // Save stays disabled when these units are already saved.
  if (await save.isDisabled()) return
  await save.click()
  await expect(page.getByText('Profile saved')).toBeVisible({ timeout: 8_000 })
}

test.afterAll(async () => {
  await closeWorkoutLifecycleEmulator()
  await closeProgressEmulator()
})

test.describe('training stabilization', () => {
  test.beforeEach(async ({ cleanup }) => {
    cleanup.add('remove training stabilization state', cleanupWorkoutLifecycleState)
    await cleanupWorkoutLifecycleState()
  })

  test('exercise picker focus settles for empty and populated sessions', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'phones keep the keyboard closed until the search is tapped')
    await page.goto('/workout/new')
    await expectAppReady(page, '/workout/new', 25_000)
    await page.getByRole('button', { name: 'Start a new session' }).click()

    const addExercise = page.getByRole('button', { name: 'Add exercise', exact: true }).first()
    await expect(addExercise).toBeVisible({ timeout: 15_000 })
    await addExercise.click()

    const picker = page.getByRole('dialog', { name: 'Add exercise' })
    const search = picker.getByRole('textbox', { name: 'Search exercises' })
    await expect(search).toBeFocused()
    expect(await countFocusEvents(page)).toBe(0)

    await search.fill('Bench Press')
    await expect(search).toBeFocused()
    expect(await countFocusEvents(page)).toBe(0)

    await picker.locator('button').filter({ hasText: /^Bench Press/ }).first().click()
    await expect(picker).toHaveCount(0)
    await expect(addExercise).toBeFocused()

    await addExercise.click()
    await expect(search).toBeFocused()
    expect(await countFocusEvents(page)).toBe(0)
    await page.keyboard.press('Escape')
    await expect(picker).toHaveCount(0)
    await expect(addExercise).toBeFocused()
  })

  test('unfinished-set confirmation preserves cancellation and saves only completed work', async ({ page }) => {
    const sessionId = 'phase-1-training-stabilization-finish'
    await seedLifecycleActiveSession({
      sessionId,
      label: 'Phase 1 training stabilization finish',
    })
    await page.goto('/workout/new')
    await expectAppReady(page, '/workout/new', 25_000)

    const firstWeight = page.getByLabel('Weight, Phase 1 Bench Press, set 1, kg').first()
    const firstReps = page.getByLabel('Reps, Phase 1 Bench Press, set 1').first()
    await selectSet(page, 1)
    await expect(firstWeight).toHaveValue('80')
    await firstWeight.fill('60')
    await firstReps.fill('8')
    await page.getByRole('button', { name: 'Add set' }).click()
    await selectSet(page, 2)
    await page.getByLabel('Weight, Phase 1 Bench Press, set 2, kg').first().fill('60')
    await page.getByLabel('Reps, Phase 1 Bench Press, set 2').first().fill('8')

    const finish = page.getByRole('button', { name: 'Finish', exact: true })
    await finish.click()
    let dialog = page.getByRole('dialog', { name: 'Finish workout?' })
    await expect(dialog).toContainText('1 set logged, 1 not logged. Only logged sets are saved.')
    const continueWorkout = dialog.getByRole('button', { name: 'Keep training' })
    await expect(continueWorkout).toBeFocused()
    await continueWorkout.click()
    await expect(dialog).toHaveCount(0)

    await expect.poll(async () => (await readLifecycleActiveSession())?.exercises?.[0]?.sets).toHaveLength(2)
    await finish.click()
    dialog = page.getByRole('dialog', { name: 'Finish workout?' })
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect(await readLifecycleWorkout(sessionId)).toBeNull()

    await finish.click()
    dialog = page.getByRole('dialog', { name: 'Finish workout?' })
    await dialog.locator('..').click({ position: { x: 2, y: 2 } })
    await expect(dialog).toHaveCount(0)
    expect(await readLifecycleWorkout(sessionId)).toBeNull()

    await finish.click()
    dialog = page.getByRole('dialog', { name: 'Finish workout?' })
    await dialog.getByRole('button', { name: 'Save 1 set and finish' }).click()
    await page.waitForURL(`/workout/${sessionId}`, { timeout: 20_000 })

    const workout = await readLifecycleWorkout(sessionId)
    expect(workout?.exercises?.[0]?.sets).toEqual([{ weight: 60, reps: 8 }])
    await expect.poll(async () => (await readLifecycleExerciseSessions(sessionId))[0]?.totalVolume).toBe(480)
  })

  test('kg and lbs presentation preserves completed-workout storage while editing', async ({ page, cleanup }) => {
    const sessionId = 'phase-1-training-stabilization-units'
    cleanup.add('remove progress unit fixtures', async () => {
      await cleanupProgressEmulatorState()
      await cleanupExerciseDetailEmulatorState()
    })
    await cleanupProgressEmulatorState()
    await cleanupExerciseDetailEmulatorState()
    await seedProgressEmulatorState(Date.now() - Date.UTC(2026, 3, 6, 12))
    await seedExerciseDetailEmulatorState()
    await seedLifecycleWorkout({
      sessionId,
      materialized: true,
      label: 'Phase 1 training stabilization units',
      exercises: [{
        exerciseId: 'bench-press',
        exerciseSource: 'global',
        name: 'Bench Press',
        sets: [{ weight: 65, reps: 8 }],
      }],
    })

    await page.goto('/profile')
    await expectAppReady(page, '/profile')
    const originalUnits = await page.getByRole('button', { name: 'lbs', exact: true }).getAttribute('aria-pressed') === 'true'
      ? 'lbs'
      : 'kg'
    cleanup.add('restore profile units', () => setProfileUnits(page, originalUnits))
    await setProfileUnits(page, 'lbs')

    await page.goto('/history')
    await expectAppReady(page, '/history')
    const historyRow = page.getByRole('button', { name: /Phase 1 training stabilization units/i })
    await expect(historyRow).toContainText('1,146 lbs')
    await historyRow.click()

    await page.locator('.workout-exercise-row').first().click()
    const detailTable = page.getByRole('table', { name: 'Sets: Bench Press' })
    await expect(detailTable.getByRole('columnheader', { name: 'Weight lbs' })).toBeVisible()
    await expect(detailTable.getByRole('cell', { name: '143.3' })).toBeVisible()
    const visibleEdit = page.locator('button:visible').filter({ hasText: /^Edit workout$/ }).first()
    await visibleEdit.click()
    const weightInput = page.getByRole('spinbutton', { name: 'Weight, Bench Press, set 1, lbs' })
    await expect(weightInput).toHaveValue('143.3')
    await page.locator('button:visible').filter({ hasText: /^Save$/ }).first().click()
    await expect(weightInput).toHaveCount(0)
    expect((await readLifecycleWorkout(sessionId))?.exercises?.[0]?.sets?.[0]?.weight).toBe(65)

    await page.locator('button:visible').filter({ hasText: /^Edit workout$/ }).first().click()
    const fractionalWeight = page.getByRole('spinbutton', { name: 'Weight, Bench Press, set 1, lbs' })
    await fractionalWeight.fill('')
    await fractionalWeight.pressSequentially('100.5')
    await expect(fractionalWeight).toHaveValue('100.5')
    await page.locator('button:visible').filter({ hasText: /^Save$/ }).first().click()
    await expect(fractionalWeight).toHaveCount(0)
    const storedWeight = (await readLifecycleWorkout(sessionId))?.exercises?.[0]?.sets?.[0]?.weight
    expect(storedWeight).toBeCloseTo(100.5 / 2.2046226218, 4)

    await page.goto(`/exercises/user/${PROGRESS_DETAIL_EXERCISE_ID}`)
    await expect(page.getByRole('heading', { name: 'Phase 7 Volume Detail' })).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('.exercise-detail-trend .exercise-detail-panel-head')).toContainText('lbs')

    await page.goto('/progress')
    await expectAppReady(page, '/progress')
    await expect(page.getByText('lbs', { exact: false }).first()).toBeVisible({ timeout: 15_000 })

    await setProfileUnits(page, 'kg')
    await page.goto(`/workout/${sessionId}`)
    await page.locator('.workout-exercise-row').first().click()
    await expect(page.getByRole('table', { name: 'Sets: Bench Press' }).getByRole('columnheader', { name: 'Weight kg' })).toBeVisible()
  })
})
