import { test, expect } from './fixtures'
import { expectAppReady } from './support/appReady'
import { installMockAiRuntime } from './support/mockAiStream'
import { cleanupExerciseDetailEmulatorState, seedExerciseDetailEmulatorState, PROGRESS_DETAIL_EXERCISE_ID, closeProgressEmulator, seedProgressEmulatorState, cleanupProgressEmulatorState } from './support/progressEmulator'
import { deleteTemplateByName } from './support/accountCleanup'
import { cleanupWorkoutLifecycleState, seedLifecycleActiveSession } from './support/workoutLifecycleEmulator'

test.use({ deviceScaleFactor: 1 })

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile' || process.env.E2E_BACKEND !== 'emulator', 'Mobile emulator audit scenarios')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 393, height: 852 })
})
test.afterAll(closeProgressEmulator)

test('ten exercise sessions chart and list readably', async ({ page, cleanup }, info) => {
  cleanup.add('remove detail fixture', cleanupExerciseDetailEmulatorState)
  await cleanupExerciseDetailEmulatorState()
  await seedExerciseDetailEmulatorState(10)
  await page.goto(`/exercises/user/${PROGRESS_DETAIL_EXERCISE_ID}`)
  await expect(page.getByRole('heading', { name: 'Phase 7 Volume Detail' })).toBeVisible()
  await expect(page.getByText(/best [0-9.,]+ kg × [0-9]+/)).toBeVisible()
  for (const width of [320, 393, 768]) {
    await page.setViewportSize({ width, height: 852 })
    await page.evaluate(() => document.fonts.ready)
    const chart = page.locator('.lift-graph .lift-line')
    await chart.scrollIntoViewIfNeeded()
    await expect(chart).toHaveAttribute('aria-label', /^([0-9.]+, ){9}[0-9.]+$/)
    const box = await chart.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1)
    await expect(page.locator('.lift-session')).toHaveCount(10)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await page.screenshot({ path: info.outputPath(`volume-${width}.png`), fullPage: true })
    const first = await chart.locator('polyline').evaluate((line: SVGPolylineElement) => {
      const point = line.points.getItem(0).matrixTransform(line.getScreenCTM()!)
      return { x: point.x, y: point.y }
    })
    await page.touchscreen.tap(first.x, first.y)
    const oldest = page.locator('.lift-session').last()
    await expect(oldest.locator('.lift-row')).toHaveAttribute('aria-expanded', 'true')
    await expect(oldest.locator('.view-workout')).toBeInViewport({ ratio: 1 })
    await oldest.locator('.lift-row').click()
  }
})

test('long template names and editor first action', async ({ page, cleanup }, info) => {
  const name = 'Powrót do regularnych workouts po dłuższej przerwie'
  cleanup.add('delete mobile audit template', () => deleteTemplateByName(page, name))
  await page.goto('/templates/new')
  await expectAppReady(page, '/templates/new')
  await page.screenshot({ path: info.outputPath('editor-empty.png'), fullPage: true })
  const add = page.getByRole('button', { name: 'Add exercise', exact: true }).first()
  await add.focus()
  await page.keyboard.press('Enter')
  const picker = page.getByRole('dialog', { name: 'Add exercises' })
  await expect(picker).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).not.toBeVisible()
  await expect(add).toBeFocused()
  await add.click()
  await picker.getByPlaceholder('Search exercises').fill('Squat')
  await picker.getByRole('button').filter({ hasText: /Squat/ }).first().click()
  await picker.getByRole('button', { name: 'Add 1 exercise' }).click()
  await expect(picker).not.toBeVisible()
  await page.screenshot({ path: info.outputPath('editor-missing-name.png'), fullPage: true })
  await page.getByPlaceholder('Name your plan').fill(name)
  await page.getByRole('button', { name: 'Save plan' }).tap()
  await expectAppReady(page, '/templates')
  await expect(page.getByRole('heading', { name: 'Open ' + name, exact: true })).toBeVisible()
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10000 })
  for (const width of [320, 393]) {
    await page.setViewportSize({ width, height: 852 })
    await settle(page)
    const title = await page.locator('.pl-name').boundingBox()
    const edit = await page.getByRole('button', { name: 'Edit plan ' + name }).boundingBox()
    const actions = await page.getByRole('button', { name: 'More actions for plan ' + name }).boundingBox()
    expect(edit!.x).toBeGreaterThanOrEqual(title!.x + title!.width)
    expect(actions!.x).toBeGreaterThanOrEqual(edit!.x + edit!.width)
    expect(actions!.x + actions!.width).toBeLessThanOrEqual(width)
    expect(title!.width).toBeGreaterThan(width * 0.45)
    await page.screenshot({ path: info.outputPath(`templates-${width}.png`), fullPage: true })
  }
})

test('coach plan preview and goal validation', async ({ page }, info) => {
  await installMockAiRuntime(page, [{ kind: 'plan', plan: {
    name: 'Powrót do regularnych workouts', summary: 'Trzy spokojne days pracy nad siłą.',
    days: [{ name: 'Całe ciało', exercises: [{ exerciseId: 'squat', exerciseSource: 'global', name: 'Przysiad ze sztangą z pauzą na dole', sets: 3, targetReps: 8, targetWeight: 60 }] }],
  } }])
  await page.goto('/chat')
  await expectAppReady(page, '/chat')
  await page.getByRole('group', { name: 'AI Coach mode' }).getByRole('button', { name: 'New plan' }).click()
  await page.getByRole('button', { name: 'Generate plan', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Plan goal' })).toBeFocused()
  await page.screenshot({ path: info.outputPath('coach-goal-validation.png') })
  await page.getByRole('textbox', { name: 'Plan goal' }).fill('Budowa siły')
  await page.getByRole('button', { name: 'Generate plan', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Powrót do regularnych workouts' })).toBeVisible()
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10000 })
  for (const width of [320, 393, 768]) {
    await page.setViewportSize({ width, height: 852 })
    await page.locator('.cp-preview').scrollIntoViewIfNeeded()
    await settle(page)
    const stats = page.locator('.cp-preview .cp-days button, .cp-preview .cp-count')
    await expect(stats).toHaveCount(2)
    for (const stat of await stats.all()) {
      expect(await stat.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    }
    expect(await page.locator('.cp-lift').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await page.locator('.cp-preview').screenshot({ path: info.outputPath(`coach-preview-${width}.png`) })
  }
})

test('active ledger pending and completed controls', async ({ page, cleanup }, info) => {
  cleanup.add('remove ledger fixture', cleanupWorkoutLifecycleState)
  await cleanupWorkoutLifecycleState()
  await seedLifecycleActiveSession({ sessionId: 'phase-1-audit-mobile-ledger' })
  await page.goto('/workout/new')
  await expectAppReady(page, '/workout/new')
  await settle(page)
  await page.screenshot({ path: info.outputPath('ledger.png'), fullPage: true })
  // Cleanup deletes the session; a save still on its way would then be refused.
  const saved = page.waitForResponse((response) => response.url().includes('/documents:commit') && response.ok())
  await page.getByRole('button', { name: 'Unmark set 1 for Phase 1 Bench Press', exact: true }).click()
  const pending = page.getByRole('button', { name: 'Mark set 1 for Phase 1 Bench Press', exact: true })
  await expect(pending).toBeVisible()
  await settle(page)
  await page.screenshot({ path: info.outputPath('ledger-pending.png'), fullPage: true })
  await page.getByRole('button', { name: 'More workout options' }).click()
  await page.getByRole('dialog', { name: 'Workout options' }).getByRole('button', { name: 'Add exercise', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Add exercise' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Add exercise' })).toHaveCount(0)
  await saved
})

async function settle(page: import('@playwright/test').Page) {
  await page.evaluate(() => document.fonts.ready)
  await expect.poll(() => page.locator('.pl-book, .workout-exercise-card, .cp-preview').evaluateAll((nodes) => nodes.every((node) => {
    let element: Element | null = node
    while (element) {
      if (Number(getComputedStyle(element).opacity) < 1) return false
      element = element.parentElement
    }
    return true
  }))).toBe(true)
}

test('progress summary', async ({ page, cleanup }, info) => {
  cleanup.add('remove progress fixture', cleanupProgressEmulatorState)
  await cleanupProgressEmulatorState()
  await seedProgressEmulatorState(Date.now() - Date.UTC(2026, 3, 25, 12))
  await page.goto('/progress')
  await expect(page.getByTestId('progress-page')).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByRole('region', { name: 'All exercises' })).toBeVisible()
  await page.getByRole('button', { name: '90 days', exact: true }).click()
  await page.getByRole('button', { name: '30 days', exact: true }).click()
  await page.evaluate(() => document.fonts.ready)
  await expect(page.locator('.progress-hero')).toContainText('Workouts')
  await page.getByRole('button', { name: 'Exercises', exact: true }).click()
  await expect(page.getByRole('button', { name: /Phase 7 Bench Press/ })).toBeVisible()
  await page.screenshot({ path: info.outputPath('progress.png'), fullPage: true })
})

test('custom exercise validation', async ({ page }, info) => {
  await page.goto('/exercises')
  await expectAppReady(page, '/exercises')
  await page.getByRole('button', { name: 'New exercise', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Add exercise', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('textbox')).toBeFocused()
  await page.getByRole('dialog').screenshot({ path: info.outputPath('custom-validation.png') })
})
