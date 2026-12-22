import { test, expect, type Locator } from './fixtures'
import { discardActiveSession } from './support/accountCleanup'
import { expectAppReady } from './support/appReady'
import { deleteLifecycleWorkout, seedLifecycleWorkout } from './support/workoutLifecycleEmulator'
import { openLargeTemplateDraft } from './support/templateDraft'

async function expectMinHitArea(locator: Locator, label: string) {
  const box = await locator.boundingBox()
  expect(box, `${label} should be visible`).not.toBeNull()
  // Mobile emulation scales layout, so an exact 44px box can read as 43.9999.
  expect(Math.round(box!.width * 100) / 100, `${label} width`).toBeGreaterThanOrEqual(44)
  expect(Math.round(box!.height * 100) / 100, `${label} height`).toBeGreaterThanOrEqual(44)
}

test.describe('Phase 4 mobile ergonomics', () => {
  test('keeps template editor operational labels at 12px or larger', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only typography contract')
    await page.setViewportSize({ width: 320, height: 844 })
    await openLargeTemplateDraft(page)

    await page.getByRole('button', { name: /^Bench Press/ }).click()
    const labels = page.locator('.pe-numbers label, .pe-stats span')
    await expect(labels).toHaveCount(5)
    for (const label of await labels.all()) {
      const size = await label.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
      expect(size).toBeGreaterThanOrEqual(12)
    }
  })

  test('preserves the 44px desktop picker close control', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desktop-only geometry contract')
    await openLargeTemplateDraft(page)
    await page.getByRole('button', { name: 'Add exercise' }).first().click()

    const close = page.getByRole('dialog', { name: 'Add exercise' })
      .getByRole('button', { name: 'Close', exact: true })
    const box = await close.boundingBox()
    expect(box, 'picker close should be visible').not.toBeNull()
    expect(box!.width).toBeCloseTo(44)
    expect(box!.height).toBeCloseTo(44)
  })

  for (const width of [320, 375, 390]) {
    test(`keeps the save dock visible without horizontal overflow at ${width}px`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'mobile', 'mobile-only contract')
      await page.setViewportSize({ width, height: 844 })
      await openLargeTemplateDraft(page)

      const dock = page.getByTestId('template-save-dock')
      await expect(dock).toBeVisible()
      const dockBox = await dock.boundingBox()
      expect(dockBox).not.toBeNull()
      expect(dockBox!.y + dockBox!.height).toBeLessThanOrEqual(844)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    })
  }

  test('keeps the dock and focused input separated at 150% text and reduced viewport', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only contract')
    await page.setViewportSize({ width: 320, height: 844 })
    await openLargeTemplateDraft(page)
    await page.evaluate(() => { document.documentElement.style.fontSize = '150%' })

    await page.getByRole('button', { name: /^Tricep Pushdown/ }).click()
    const input = page.getByRole('spinbutton', { name: /Starting weight .*Tricep Pushdown/ })
    await input.focus()
    await page.setViewportSize({ width: 320, height: 500 })
    await input.scrollIntoViewIfNeeded()
    await expect(input).toBeFocused()
    await expect(input).toBeInViewport({ ratio: 1 })
    const dock = page.getByTestId('template-save-dock')
    await expect(dock).toBeInViewport({ ratio: 1 })
    const dockBox = await dock.boundingBox()
    expect((await input.boundingBox())!.y).toBeGreaterThanOrEqual(dockBox!.y + dockBox!.height)
  })

  test('dirty template editor guards the Plans button and browser back', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only contract')
    await page.setViewportSize({ width: 390, height: 844 })
    await openLargeTemplateDraft(page)

    const name = page.getByRole('textbox', { name: 'Name', exact: true })
    await name.fill('Upper / Lower 4× zmieniony')
    await name.blur()

    await page.getByRole('button', { name: 'Plans', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Leave editor?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Stay' }).click()
    await expect(page).toHaveURL(/\/templates\/new/)
    await expect(dialog).toBeHidden()
    await expect(name).toHaveValue('Upper / Lower 4× zmieniony')

    await page.evaluate(() => history.back())
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Leave without saving' }).click({ noWaitAfter: true })
    await expect(page).toHaveURL(/\/templates$/)
  })

  test('exposes 44px BottomNav, picker and template-editor targets at 320px', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only contract')
    await page.setViewportSize({ width: 320, height: 844 })
    await page.goto('/templates')
    await expectAppReady(page, '/templates')

    const navBoxes = []
    const navItems = [
      ['Train', /^Train$/],
      ['History', /^History$/],
      ['Progress', /^Progress$/],
      ['Coach', /^Coach$/],
    ] as const
    for (const [label, accessibleName] of navItems) {
      const item = page.getByRole('navigation', { name: 'Bottom navigation' })
        .getByRole('button', { name: accessibleName })
      await expectMinHitArea(item, `BottomNav ${label}`)
      navBoxes.push((await item.boundingBox())!)
    }
    for (let index = 1; index < navBoxes.length; index += 1) {
      expect(navBoxes[index].x).toBeGreaterThanOrEqual(navBoxes[index - 1].x + navBoxes[index - 1].width)
    }
    await openLargeTemplateDraft(page)
    await page.getByRole('button', { name: /^Bench Press/ }).click()
    await expectMinHitArea(page.getByRole('button', { name: /Remove exercise Bench Press/ }).first(), 'template delete')

    await page.getByRole('button', { name: 'Add exercise' }).first().click()
    const picker = page.getByRole('dialog', { name: 'Add exercise' })
    await expectMinHitArea(picker.getByRole('button', { name: 'Close', exact: true }), 'picker close')
    await expectMinHitArea(picker.getByRole('button', { name: 'All' }), 'picker category')
  })

  test('exposes 44px route filter targets at 320px', async ({ page, cleanup }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only contract')
    await page.setViewportSize({ width: 320, height: 844 })

    await page.goto('/exercises')
    await expectAppReady(page, '/exercises')
    await page.getByRole('button', { name: 'Filters' }).click()
    await expectMinHitArea(
      page.getByRole('group', { name: 'Exercise category' }).getByRole('button', { name: 'All', exact: true }),
      'exercise category',
    )

    await page.getByRole('dialog', { name: 'Filters' }).getByRole('button', { name: /^Show / }).click()
    await page.getByRole('button', { name: 'New exercise' }).click()
    const muscleButton = page.getByRole('group', { name: 'Muscle groups' })
      .getByRole('button', { name: 'Chest', exact: true })
    await expectMinHitArea(
      muscleButton,
      'exercise form muscle',
    )
    expect(await muscleButton.evaluate((element) => getComputedStyle(element).cursor)).toBe('pointer')
    expect(await muscleButton.evaluate((element) => getComputedStyle(element).transitionProperty)).not.toContain('all')
    await page.getByRole('button', { name: 'Close form' }).click()

    if (process.env.E2E_BACKEND === 'emulator') {
      const sessionId = 'phase-1-filter-targets'
      cleanup.add('remove history filter fixture', () => deleteLifecycleWorkout(sessionId))
      await seedLifecycleWorkout({ sessionId, materialized: true, label: 'Phase 1 Bench' })
    }
    await page.goto('/history')
    await expectAppReady(page, '/history')
    await expectMinHitArea(page.getByRole('button', { name: '90 days', exact: true }), 'history range')
    const historySearch = page.getByLabel('Search workout history')
    await historySearch.fill('bench')
    expect(await page.evaluate(() => Array.from(document.styleSheets).some((sheet) => {
      try {
        return Array.from(sheet.cssRules).some((rule) => (
          rule instanceof CSSStyleRule
          && rule.selectorText === '.history-search-input::-webkit-search-cancel-button'
          && (rule.style.appearance === 'none' || rule.style.getPropertyValue('-webkit-appearance') === 'none')
        ))
      } catch {
        return false
      }
    }))).toBe(true)
    await expectMinHitArea(page.getByRole('button', { name: 'Clear search' }), 'history clear search')

    await page.goto('/progress')
    await expectAppReady(page, '/progress')
    await expectMinHitArea(page.getByRole('button', { name: '90 days', exact: true }), 'progress range')

    await page.goto('/chat')
    await expectAppReady(page, '/chat')
    await page.getByRole('group', { name: 'AI Coach mode' }).getByRole('button', { name: /^New plan/ }).click()
    await expectMinHitArea(
      page.getByRole('group', { name: 'Training days per week' }).getByRole('button', { name: '3', exact: true }),
      'coach plan days',
    )

    cleanup.add('discard active session', () => discardActiveSession(page))
    await page.goto('/workout/new')
    await expectAppReady(page, '/workout/new', 25_000)
    const staleSession = page.getByRole('button', { name: 'Discard and start again' })
    if (await staleSession.isVisible().catch(() => false)) {
      await staleSession.click()
    }
    const startSession = page.getByRole('button', { name: 'Start a new session' })
    if (await startSession.isVisible().catch(() => false)) {
      await startSession.click()
    }
    const finish = await page.getByRole('button', { name: 'Finish' }).boundingBox()
    expect((finish?.x ?? 0) + (finish?.width ?? 0)).toBeLessThanOrEqual(320)
    await page.getByRole('button', { name: 'More workout options' }).click()
    await expectMinHitArea(
      page.getByRole('dialog', { name: 'Workout options' }).getByRole('button', { name: /^Session type/ }),
      'workout type',
    )
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Workout options' })).toHaveCount(0)
  })
})
