import { test, expect, type Page } from './fixtures'
import { deleteTemplateByName, discardActiveSession } from './support/accountCleanup'
import { expectAppReady } from './support/appReady'

const PASTED_PLAN_NAME = '_E2E Pasted plan_'
const PASTED = `${PASTED_PLAN_NAME}

Upper
T-bar row 3x8
Biceps 3x12 14 kg

Lower
Przysiad 4x6 90kg
Przywodziciele 3x12 50 kg`

async function chooseFor(page: Page, line: string, exercise: string): Promise<void> {
  await page.locator('.review-row').filter({ hasText: line }).click()
  const picker = page.getByRole('dialog', { name: 'Which exercise?' })
  await picker.locator('.exercise-picker-result').filter({ hasText: new RegExp(`^${exercise}`) }).first().click()
  await expect(picker).not.toBeVisible()
}

async function expectFirstSetTest(page: Page, exercise: string): Promise<void> {
  const panel = page.getByRole('region', { name: 'Current set' })
  await expect(panel).toBeVisible({ timeout: 15_000 })
  // An exercise without history gets no note until its first set gives a weight to apply.
  await expect(page.getByText('First set is a test', { exact: true })).toHaveCount(0)
  // A loaded set without weight is asked about instead of being logged as 0.
  await panel.getByRole('button', { name: new RegExp(`^Log set 1 for ${exercise}`) }).click()
  await expect(page.getByText('No weight entered. Log this set without weight?')).toBeVisible()
  await expect(panel.getByRole('button', { name: new RegExp(`^Log set 1 for ${exercise}`) })).toBeVisible()
  await panel.getByRole('spinbutton', { name: /^Weight,/ }).fill('60')
  await panel.getByRole('spinbutton', { name: /^Reps,/ }).fill('8')
  await page.clock.fastForward(1000)
  // Leaving before the logged set is saved lets that save race the cleanup's discard, and the emulator refuses it.
  const saved = page.waitForResponse((response) => response.url().includes('/documents:commit') && response.ok()
    && response.request().postData()?.includes('"done":{"booleanValue":true}') === true)
  await panel.getByRole('button', { name: new RegExp(`^Log set 1 for ${exercise}`) }).click()
  // The next set already carries the first set's weight, so no note repeats it.
  await expect(panel.getByRole('spinbutton', { name: /^Weight,/ })).toHaveValue('60')
  await expect(page.getByText(/^From your first set: \d/)).toHaveCount(0)
  await saved
}

test.describe('Plan from text', () => {
  test('a pasted plan resolves its open lines, saves, and starts with a first-set test', async ({ page, cleanup }) => {
    await page.clock.install()
    cleanup.add('discard active session', () => discardActiveSession(page))
    cleanup.add('delete pasted plan', () => deleteTemplateByName(page, PASTED_PLAN_NAME))

    await page.goto('/templates')
    await expectAppReady(page, '/templates')
    const paste = page.getByRole('button', { name: 'Paste a plan', exact: true })
    if (!await paste.isVisible()) await page.getByRole('button', { name: 'New plan', exact: true }).click()
    await paste.click()
    await page.getByRole('textbox', { name: 'Plan text' }).fill(PASTED)
    await page.getByRole('button', { name: 'Continue' }).click()

    await expect(page.getByRole('heading', { name: PASTED_PLAN_NAME })).toBeVisible()
    const save = page.getByRole('button', { name: 'Save plan', exact: true })
    await expect(page.getByRole('button', { name: 'Match 2 exercises' })).toBeVisible()
    await expect(save).toHaveCount(0)

    await chooseFor(page, 'Biceps', 'Barbell Curl')
    await page.getByRole('button', { name: 'Lower', exact: true }).click()
    await chooseFor(page, 'Przywodziciele', 'Hip Adduction')
    await expect(save).toBeEnabled()
    await save.click()

    await page.waitForURL('/templates', { timeout: 15_000 })
    const toggle = page.getByRole('button', { name: PASTED_PLAN_NAME, exact: true })
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await page.getByRole('button', { name: `Open Upper in ${PASTED_PLAN_NAME}` }).click()
    await page.getByRole('button', { name: 'Start workout', exact: true }).click()
    await page.waitForURL('/workout/new', { timeout: 15_000 })
    await expectFirstSetTest(page, 'T-Bar Row')
  })
})

test.describe('Starter plan', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('an empty Train adds the starter plan and starts day A with a first-set test', async ({ page, request }) => {
    await page.clock.install()
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    const email = `starter-${Date.now()}@ironlog.local`
    const password = process.env.TEST_PASSWORD!
    const signUp = await request.post(
      'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key',
      { data: { email, password, returnSecureToken: true } },
    )
    expect(signUp.ok()).toBe(true)

    await page.goto('/login')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL('/onboarding', { timeout: 20_000 })
    await page.getByLabel('Name').fill('Starter E2E')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL('/dashboard', { timeout: 20_000 })

    await expect(page.getByRole('button', { name: 'Paste a plan' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('button', { name: 'Build a plan' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start empty workout' })).toBeVisible()
    await page.getByRole('button', { name: /Try a starter plan/ }).click()
    await page.getByRole('button', { name: 'Use this plan' }).click()

    const start = page.getByRole('button', { name: 'Start workout · Day A' })
    await expect(start).toBeVisible({ timeout: 15_000 })
    await start.click()
    await page.waitForURL('/workout/new', { timeout: 15_000 })
    await expectFirstSetTest(page, 'Squat')
  })
})

test.describe('First plan from Train', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  async function freshAccount(page: Page, request: import('@playwright/test').APIRequestContext, name: string) {
    const email = `${name.toLowerCase()}-${Date.now()}-${Math.round(Math.random() * 1e6)}@ironlog.local`
    const password = process.env.TEST_PASSWORD!
    const signUp = await request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key', { data: { email, password, returnSecureToken: true } })
    expect(signUp.ok()).toBe(true)
    await page.goto('/login')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL('/onboarding', { timeout: 20_000 })
    await page.getByLabel('Name').fill(name)
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL('/dashboard', { timeout: 20_000 })
  }

  test('a trial counts once and Apply changes only the open sets, leaving the plan intact', async ({ page, request }) => {
    await page.clock.install()
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    await freshAccount(page, request, 'Trial')
    await page.getByRole('button', { name: 'Paste a plan' }).click()
    await page.getByRole('textbox', { name: 'Plan text' }).fill('Push\nBench Press 4x6')
    await page.getByRole('button', { name: 'Review plan' }).click()
    await page.locator('button[type="submit"]:visible').filter({ hasText: 'Save plan' }).click()
    await page.getByRole('button', { name: /^Start workout/ }).click()
    await expect(page.locator('.workout-set-header')).toContainText('Target')
    await expect(page.locator('.workout-set-previous')).toHaveText(Array(4).fill('6 reps'))
    const panel = page.getByRole('region', { name: 'Current set' })
    const weight = panel.getByRole('spinbutton', { name: /^Weight,/ })
    // A click waits for the session to leave its inert preview. A bare fill can miss the field.
    await weight.click()
    await weight.fill('60')
    await panel.getByRole('spinbutton', { name: /^Reps,/ }).fill('8')
    await panel.getByRole('button', { name: /^Log set 1/ }).click()
    await page.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(page.locator('.workout-set-today')).toHaveText(['60 × 8', '62.5 × 6', '62.5 × 6', '62.5 × 6'])
    await expect(page.locator('.workout-set-row[data-done]')).toHaveCount(1)
    await expect(page.locator('.workout-set-previous')).toHaveText(Array(4).fill('6 reps'))
    await page.clock.fastForward(1000)
    await weight.fill('61')
    await panel.getByRole('button', { name: /^Log set 2/ }).click()
    await expect(page.locator('.workout-set-row[data-done] .workout-set-today')).toHaveText(['60 × 8', '61 × 6'])
  })

  test('a plan pasted on Train saves back to Train, and an unloaded lunge can be logged on purpose', async ({ page, request }) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    await freshAccount(page, request, 'Return')
    await page.getByRole('button', { name: 'Paste a plan' }).click()
    await page.getByRole('textbox', { name: 'Plan text' }).fill('Legs\nLunge 3x10\nSquat 3x5 80 kg\nTriceps 3x12 20 kg')
    await page.getByRole('button', { name: 'Review plan' }).click()
    await expect(page).toHaveURL('/templates/new')
    await page.getByRole('button', { name: /Match/ }).click()
    const picker = page.getByRole('dialog', { name: 'Which exercise?' })
    await picker.getByLabel('Search exercises').fill('qzzzz')
    await expect(picker.getByText('No results')).toBeVisible()
    await expect(picker.getByRole('button', { name: 'Create “Triceps”' })).toBeVisible()
    await picker.getByRole('button', { name: 'Remove line' }).click()
    await page.locator('button[type="submit"]:visible').filter({ hasText: 'Save plan' }).click()
    await expect(page).toHaveURL('/dashboard', { timeout: 20_000 })
    // A one-day plan shows one name, the plan's.
    const start = page.getByRole('button', { name: 'Start workout · Pasted plan' })
    await expect(start).toBeVisible({ timeout: 15_000 })

    await start.click()
    await page.waitForURL('/workout/new', { timeout: 15_000 })
    const panel = page.getByRole('region', { name: 'Current set' })
    await panel.getByRole('button', { name: /^Log set 1 for Lunge/ }).click()
    await page.getByRole('button', { name: 'Log without weight' }).click()
    await expect(panel.getByRole('button', { name: /^Log set 2 for Lunge/ })).toBeVisible()
  })

  test('Build a plan from Train goes back to Train', async ({ page, request }) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    await freshAccount(page, request, 'Build')
    await page.getByRole('button', { name: 'Build a plan' }).click()
    await expect(page).toHaveURL('/templates/new')
    // The editor's own back link, not the tab bar's Train.
    const back = page.locator('.pe-header').getByRole('button', { name: 'Train' })
    await expect(back).toHaveText('Train')
    await back.click()
    await expect(page).toHaveURL('/dashboard')
    await expect(page.getByRole('button', { name: /Try a starter plan/ })).toBeVisible({ timeout: 15_000 })
  })
})
