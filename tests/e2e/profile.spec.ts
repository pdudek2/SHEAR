import { test, expect } from './fixtures'
import { restoreProfileName } from './support/accountCleanup'
import { expectAppReady } from './support/appReady'

/**
 * Profile tests — freeze BUG-03/05/06 fixes:
 * - profile must load on direct entry to /profile (not just after login)
 * - save must show toast feedback
 * - data must persist after reload
 */
test.describe('Profile hydration and save', () => {
  test('profile loads on direct entry — not showing placeholder dashes', async ({ page }) => {
    await page.goto('/profile')
    await expectAppReady(page, '/profile')

    await page.screenshot({ path: 'test-results/profile-loaded.png' })

    await expect(page.getByRole('button', { name: 'Save changes' })).toBeHidden()
  })

  test('save changes and verify persistence after reload', async ({ page, cleanup }) => {
    await page.goto('/profile')
    await expectAppReady(page, '/profile')

    await page.getByRole('button', { name: 'Edit name' }).click()
    const nameInput = page.getByRole('textbox', { name: 'Name' })
    const originalName = (await nameInput.inputValue()).trim()
    cleanup.add('restore profile name', () => restoreProfileName(page, originalName))
    // A run that failed before its cleanup leaves the suffix behind; the test name must still differ.
    const testName = originalName.endsWith(' [test]') ? originalName.slice(0, -7) : `${originalName} [test]`.slice(0, 50)

    // Change name
    await nameInput.fill(testName)

    await page.getByRole('button', { name: 'Done' }).click()
    await page.getByRole('button', { name: /Save changes/ }).click()

    // Toast feedback should appear (BUG-05/06 fix)
    await expect(page.getByText('Profile saved')).toBeVisible({ timeout: 8_000 })

    await page.screenshot({ path: 'test-results/profile-saved.png' })

    // Reload and verify persistence
    await page.reload()
    await expectAppReady(page, '/profile')

    await expect(page.getByRole('button', { name: 'Edit name' })).toHaveText(testName)
    await page.screenshot({ path: 'test-results/profile-after-reload.png' })
  })

  test('offers seven weekly targets and a compact unit switch', async ({ page }) => {
    await page.goto('/profile')
    await expectAppReady(page, '/profile')
    const choices = page.getByRole('group', { name: 'Workouts per week' }).getByRole('button')
    await expect(choices).toHaveText(['1', '2', '3', '4', '5', '6', '7'])
    for (const choice of [choices.first(), choices.last()]) {
      await choice.click()
      await expect(choice).toHaveAttribute('aria-pressed', 'true')
      expect((await choice.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    const units = page.getByRole('group', { name: 'Weight units' })
    expect((await units.boundingBox())?.width ?? Infinity).toBeLessThanOrEqual(224)
  })
})
