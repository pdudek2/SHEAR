import { writeFile } from 'node:fs/promises'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from './fixtures'
import { expectAppReady } from './support/appReady'
import { cleanupWorkoutLifecycleState, seedLifecycleActiveSession } from './support/workoutLifecycleEmulator'

const PHASE_3_AXE_RULES = [
  'aria-allowed-attr',
  'aria-command-name',
  'aria-dialog-name',
  'aria-hidden-focus',
  'aria-input-field-name',
  'aria-required-attr',
  'aria-roles',
  'aria-valid-attr-value',
  'button-name',
  'duplicate-id-aria',
  'form-field-multiple-labels',
  'label',
  'nested-interactive',
  'select-name',
] as const

const AXE_ROUTES = [
  '/dashboard',
  '/templates/new',
  '/exercises',
  '/chat',
] as const

function formatViolations(violations: Awaited<ReturnType<AxeBuilder['analyze']>>['violations']) {
  return violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.flatMap((node) => node.target),
  }))
}

test.describe('Phase 3 navigation accessibility', () => {
  test('hidden mobile navigation leaves the focus order and returns safely', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only hidden navigation contract')

    await page.goto('/profile')
    await expectAppReady(page, '/profile')

    const nav = page.locator('nav.bottom-nav')
    const start = nav.locator('button[aria-label="Train"]')
    await expect(nav).not.toHaveAttribute('aria-hidden', 'true')

    await page.getByRole('button', { name: 'Edit name' }).click()
    await expect(page.getByRole('textbox', { name: 'Name' })).toBeFocused()
    await expect(nav).toHaveAttribute('aria-hidden', 'true')
    await expect.poll(() => nav.evaluate((element) => (element as HTMLElement).inert)).toBe(true)

    await start.evaluate((element) => element.focus())
    await expect(start).not.toBeFocused()

    await page.keyboard.press('Escape')
    await expect(nav).not.toHaveAttribute('aria-hidden', 'true')
    await start.focus()
    await expect(start).toBeFocused()
  })

  test('mobile navigation stays on screen while the page scrolls', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only navigation contract')

    await page.goto('/profile')
    await expectAppReady(page, '/profile')

    const nav = page.locator('nav.bottom-nav')
    await page.mouse.wheel(0, 600)
    await expect(nav).not.toHaveAttribute('aria-hidden', 'true')
    await expect(nav).toBeInViewport()
  })

  test('desktop profile action communicates the current page', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desktop profile navigation contract')

    await page.goto('/profile')
    await expectAppReady(page, '/profile')
    await expect(page.getByRole('button', { name: 'Profile' })).toHaveAttribute('aria-current', 'page')
  })

  test('mobile navigation leaves the focus order on the workout screen', async ({ page, cleanup }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile workout navigation contract')
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'emulator-only active session fixture')
    // Without an active session /workout/new is a resting page and keeps the bar as the way out.
    cleanup.add('remove active session fixture', cleanupWorkoutLifecycleState)
    await cleanupWorkoutLifecycleState()
    await seedLifecycleActiveSession({ sessionId: 'phase-1-nav-focus-order', label: 'Phase 1 nav focus order' })

    await page.goto('/workout/new')
    await expectAppReady(page, '/workout/new', 25_000)
    const nav = page.locator('nav.bottom-nav')
    await expect(nav).toHaveAttribute('aria-hidden', 'true')
    await expect.poll(() => nav.evaluate((element) => (element as HTMLElement).inert)).toBe(true)
  })
})

test('essential mobile labels render at 12px or larger', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'mobile typography contract')
  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')

  const labels = page.locator('.bottom-nav-button > span')
  expect(await labels.count()).toBeGreaterThan(0)
  for (const label of await labels.all()) {
    const fontSize = await label.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
    expect(fontSize).toBeGreaterThanOrEqual(12)
  }
})

test('primary mobile controls expose at least 44px hit areas', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'mobile-only hit-area contract')
  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')

  const controls = [
    page.getByRole('button', { name: 'SHEAR — home' }),
    page.locator('nav.bottom-nav').getByRole('button', { name: 'History' }),
  ]

  for (const control of controls) {
    const box = await control.boundingBox()
    expect(Math.round((box?.width ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44)
    expect(Math.round((box?.height ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44)
  }
})

test('desktop top navigation actions expose at least 44px hit areas', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop-only hit-area contract')
  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')

  const controls = await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button').all()

  for (const control of controls) {
    await expect(control).toBeVisible()
    const box = await control.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  }
})

test('desktop Resume workout exposes at least a 44px hit area', async ({ page, cleanup }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop-only hit-area contract')
  test.skip(process.env.E2E_BACKEND !== 'emulator', 'emulator-only active session fixture')
  cleanup.add('remove active session fixture', cleanupWorkoutLifecycleState)
  await cleanupWorkoutLifecycleState()
  await seedLifecycleActiveSession({ sessionId: 'phase-1-resume-hit-area', label: 'Phase 1 resume hit area' })

  await page.goto('/history')
  await expectAppReady(page, '/history')

  const resume = page.getByRole('button', { name: 'Resume workout', exact: true })
  await expect(resume).toBeVisible()
  const box = await resume.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
})

test.describe('Phase 3 targeted Axe smoke', () => {
  for (const route of AXE_ROUTES) {
    test(`${route} has no Phase 3 Axe violations`, async ({ page }) => {
      await page.goto(route)
      await expectAppReady(page, route)

      const results = await new AxeBuilder({ page })
        .withRules([...PHASE_3_AXE_RULES])
        .analyze()

      expect(results.violations, JSON.stringify(formatViolations(results.violations), null, 2))
        .toEqual([])
    })
  }
})

test('attaches route accessibility snapshots for manual review', async ({ page }, testInfo) => {
  for (const route of AXE_ROUTES) {
    await page.goto(route)
    await expectAppReady(page, route)

    const navigation = route === '/templates/new'
      ? page.locator('.pe-header').filter({ has: page.getByRole('button', { name: 'Plans', exact: true }) })
      : page.getByRole('navigation', { name: testInfo.project.name === 'mobile' ? 'Bottom navigation' : 'Main navigation' })
    await expect(navigation).toBeVisible()
    const regions = {
      navigation,
      main: page.getByRole('main'),
    }

    for (const [regionName, locator] of Object.entries(regions)) {
      const snapshot = await locator.ariaSnapshot()
      const routeName = route === '/dashboard' ? 'dashboard' : route.slice(1).replaceAll('/', '-')
      const snapshotPath = testInfo.outputPath(`${routeName}-${regionName}.aria.yml`)
      await writeFile(snapshotPath, snapshot, 'utf8')
      await testInfo.attach(`${routeName}-${regionName}.aria.yml`, {
        path: snapshotPath,
        contentType: 'text/yaml',
      })
    }
  }
})
