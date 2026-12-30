import { test, expect } from './fixtures'

test.use({ storageState: { cookies: [], origins: [] } })

test('resume registration and return to the saved starter workout without an empty Today', async ({ page }) => {
  test.skip(process.env.E2E_BACKEND !== 'emulator', 'Creates a new account and workout on the local emulators')
  const email = `first-${crypto.randomUUID()}@ironlog.local`
  const password = process.env.TEST_PASSWORD!
  const credentials = async () => {
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
  }

  await page.goto('/dashboard')
  await expect(page).toHaveURL('/login')
  await page.getByRole('link', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Create account' })).toBeVisible()
  await credentials()
  const databases = await page.evaluate(async () => (await indexedDB.databases()).map((entry) => entry.name))
  expect(databases).not.toContain('shear-tabs')
  expect(databases.some((name) => name?.startsWith('firestore/'))).toBe(false)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByLabel('Your name')).toBeVisible()
  await page.reload()
  await page.getByLabel('Your name').fill('Unfinished')
  await page.getByRole('link', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/login')
  await credentials()
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByLabel('Your name')).toHaveValue('')
  await page.getByLabel('Your name').fill('Patryk')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('button', { name: /Try a starter plan/ }).click()
  await page.getByRole('button', { name: 'Use this plan' }).click()
  await page.getByRole('button', { name: 'Start workout · Day A' }).click()

  const panel = page.getByRole('region', { name: 'Current set' })
  const weight = panel.getByRole('spinbutton', { name: /^Weight, Squat, set 1, kg/ })
  await weight.click()
  await weight.pressSequentially('100')
  await expect(weight).toHaveValue('100')
  await expect(panel.getByRole('spinbutton', { name: /^Reps,/ })).toHaveValue('8')
  await panel.getByRole('button', { name: /^Log set 1 for Squat/ }).click()
  await expect(page.getByRole('button', { name: /Skip rest/ })).toBeVisible()
  await page.getByRole('button', { name: 'Finish', exact: true }).first().click()
  await page.getByRole('button', { name: 'Save 1 set and finish' }).click()
  await expect(page).toHaveURL(/\/workout\/(?!new$)[^/]+$/)
  await expect(page.getByText('Squat', { exact: true }).first()).toBeVisible()

  await page.goto('/profile')
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page).toHaveURL('/login')
  await credentials()
  const emptyToday = await page.evaluateHandle(() => {
    const state = { seen: false }
    new MutationObserver(() => {
      if (document.querySelector('.first-today')) state.seen = true
    }).observe(document.body, { childList: true, subtree: true })
    return state
  })
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('button', { name: /View result · .+ · 1 set/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Day B' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start Day B' })).toBeEnabled()
  expect(await emptyToday.evaluate(state => state.seen)).toBe(false)
})
