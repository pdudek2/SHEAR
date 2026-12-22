import { test, expect } from './fixtures'
import { discardActiveSession } from './support/accountCleanup'
import { expectAppReady } from './support/appReady'

test.describe('Critical application contract', () => {
  test('workout route reaches a terminal ready state', async ({ page, cleanup }) => {
    cleanup.add('discard active session', () => discardActiveSession(page))
    await page.goto('/workout/new')
    await expectAppReady(page, '/workout/new', 25_000)
  })

  test('history route reaches a loaded empty-or-data state', async ({ page }) => {
    await page.goto('/history')
    await expectAppReady(page, '/history')
  })

  test('template editor opens from the loaded templates screen', async ({ page }) => {
    await page.goto('/templates')
    await expectAppReady(page, '/templates')
    const build = page.getByRole('button', { name: 'Build a plan', exact: true })
    if (await build.isVisible()) await build.click()
    else {
      await page.getByRole('button', { name: 'New plan', exact: true }).click()
      await page.getByRole('button', { name: 'Start from scratch' }).click()
    }
    await expectAppReady(page, '/templates/new')
  })

  test('progress reaches an interactive loaded state', async ({ page }) => {
    await page.goto('/progress')
    await expectAppReady(page, '/progress', 20_000)
    const range = page.getByRole('group', { name: 'Date range' })
    await range.getByRole('button', { name: '90 days' }).click()
    await page.getByRole('dialog', { name: 'Date range' }).getByRole('button', { name: '30 days' }).click()
    await expect(range.getByRole('button', { name: '30 days' })).toBeVisible()
  })

  test('dashboard exposes its primary workout action', async ({ page }) => {
    await page.goto('/dashboard')
    await expectAppReady(page, '/dashboard')
  })

})

test.describe('Unauthenticated application contract', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('unauthenticated user is redirected to login', async ({ context }) => {
    const page = await context.newPage()
    await page.goto('/dashboard')
    await expect(page).toHaveURL('/login', { timeout: 10_000 })
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
    await page.close()
  })
})
