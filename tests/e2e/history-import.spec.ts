import { expectAppReady } from './support/appReady'
import { test, expect, type Page } from './fixtures'

// Three workouts the way a sheet from Notion has them: Polish headers, a muscle name to map, one set marked to check.
// Dated 20, 18 and 16 days ago, so they stay inside the exercise page's Year range.
const day = (offset: number) => {
  const date = new Date()
  date.setDate(date.getDate() - 20 + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const [FIRST, SECOND, THIRD] = [day(0), day(2), day(4)]
const HISTORY = `Data;Numer_treningu;Typ;Ćwiczenie;Seria;Powtórzenia;Ciężar_kg;Status
${FIRST};1;UPPER;Wyciskanie na ławce;1;8;60;Wykonano
${FIRST};1;UPPER;Wyciskanie na ławce;2;8;60;Wykonano
${FIRST};1;UPPER;Biceps;1;12;12,5;Wykonano
${SECOND};2;LOWER;Przysiad;1;5;100;Wykonano
${SECOND};2;LOWER;Przysiad;2;5;100;Do weryfikacji
${THIRD};3;UPPER;Wyciskanie na ławce;1;8;62,5;Wykonano
${THIRD};3;UPPER;Wyciskanie na ławce;2;8;62,5;Nie wykonano
`

async function signUpFresh(page: Page, request: import('@playwright/test').APIRequestContext) {
  const email = `history-${Date.now()}-${Math.round(Math.random() * 1e6)}@ironlog.local`
  const password = process.env.TEST_PASSWORD!
  const signUp = await request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key', { data: { email, password, returnSecureToken: true } })
  expect(signUp.ok()).toBe(true)
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/onboarding', { timeout: 20_000 })
  await page.getByLabel('Name').fill('History E2E')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL('/dashboard', { timeout: 20_000 })
  await expectAppReady(page, '/dashboard')
}

async function chooseFile(page: Page, name: string, text: string) {
  const input = page.locator('input[type=file]')
  await expect(input).toBeEnabled()
  await input.setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text, 'utf8') })
}

test.describe('History import', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('imports a Notion sheet, maps the muscle name, shows the workouts without a time, exports them and undoes the import', async ({ page, request }) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    await signUpFresh(page, request)

    await page.goto('/history')
    await page.getByRole('button', { name: 'Import history from a file' }).click()
    await expect(page).toHaveURL('/history/import')
    await expect(page.getByText('Choose a CSV file')).toBeVisible({ timeout: 15_000 })
    await chooseFile(page, 'notion.csv', HISTORY)

    const submit = page.getByRole('button', { name: 'Import 3 workouts' })
    await expect(page.getByText('Choose 1 exercise to import')).toBeVisible()
    await expect(submit).toBeDisabled()
    await expect(page.getByText('1 set marked to verify in the file')).toBeVisible()
    await page.getByText(/1 row was not imported/).click()
    await expect(page.getByText(/Line 8 Not done/)).toBeVisible()

    await page.getByRole('button', { name: 'Choose exercise' }).click()
    const picker = page.getByRole('dialog', { name: 'Choose for “Biceps”' })
    await picker.locator('.exercise-picker-result').filter({ hasText: /^Barbell Curl/ }).first().click()
    await expect(picker).not.toBeVisible()
    await expect(page.getByText('3 workouts · 5 sets')).toBeVisible()
    await submit.click()
    await expect(page.getByRole('heading', { name: '3 workouts imported' })).toBeVisible({ timeout: 30_000 })

    await page.getByRole('link', { name: 'View history' }).click()
    await page.getByRole('button', { name: '90 days' }).click()
    await page.getByRole('button', { name: 'All', exact: true }).click()
    const rows = page.locator('.history-workout-row')
    await expect(rows).toHaveCount(3)
    await expect(rows.first()).not.toContainText('min')
    await expect(page.getByRole('heading', { name: 'Upper' }).first()).toBeVisible()

    const search = page.getByRole('searchbox', { name: 'Search workout history' })
    await search.fill('Upper')
    await expect(rows).toHaveCount(2)
    await page.getByRole('button', { name: 'Profile' }).click()
    await page.getByRole('button', { name: '7', exact: true }).click()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('button', { name: 'Save and continue' }).click()
    await expect(search).toHaveValue('Upper')
    await expect(rows).toHaveCount(2)
    await expect(page.getByRole('button', { name: 'All', exact: true })).toBeVisible()

    await page.goto('/exercises/global/squat')
    const trend = page.locator('.lib-detail .lift-detail')
    await trend.getByRole('button', { name: '90 days' }).click()
    await page.getByRole('button', { name: 'Year' }).click()
    await trend.getByRole('group', { name: 'Chart measure' }).getByRole('button', { name: 'Volume' }).click()
    await expect(trend.getByRole('heading', { name: '500 kg' })).toBeVisible()

    // The export carries the imported sets, and the same file now meets the days already in SHEAR.
    await page.goto('/profile')
    await expect(page.locator('.profile-since').first()).toHaveText(`Since ${new Date(`${FIRST}T12:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}`, { timeout: 15_000 })
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export history' }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/^shear-history-\d{4}-\d{2}-\d{2}\.csv$/)
    const exported = await (await file.createReadStream()).toArray()
    const text = Buffer.concat(exported).toString('utf8')
    expect(text.trim().split('\r\n')).toHaveLength(6)
    expect(text).toContain(`${SECOND},12:00,2,Lower,Squat,1,5,100`)

    await page.goto('/history/import')
    await expect(page.getByText('Choose a CSV file')).toBeVisible({ timeout: 15_000 })
    await chooseFile(page, 'shear.csv', text)
    await expect(page.getByText('Already in SHEAR')).toHaveCount(3)
    await expect(page.getByRole('button', { name: 'Import 0 workouts' })).toBeDisabled()

    await page.goto('/history/import')
    await chooseFile(page, 'notion.csv', HISTORY)
    await page.getByRole('button', { name: 'Choose exercise' }).click()
    await page.getByRole('dialog', { name: 'Choose for “Biceps”' }).locator('.exercise-picker-result').first().click()
    await page.locator('.history-import-workout input').evaluateAll((boxes) => boxes.forEach((box) => { if (!(box as HTMLInputElement).checked) (box as HTMLInputElement).click() }))
    await page.getByRole('button', { name: 'Import 3 workouts' }).click()
    await expect(page.getByRole('heading', { name: '3 workouts imported' })).toBeVisible({ timeout: 30_000 })
    await page.getByRole('button', { name: 'Undo import' }).click()
    await expect(page.getByRole('heading', { name: 'Import undone' })).toBeVisible({ timeout: 30_000 })
    await page.goto('/history')
    await page.getByRole('button', { name: '90 days' }).click()
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await expect(page.locator('.history-workout-row')).toHaveCount(3)
  })

  test('undoes both known workouts and a batch that was saved before its reply was lost', async ({ page, request, expectedBrowserDiagnostics }, testInfo) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    await signUpFresh(page, request)
    const days = Array.from({ length: 11 }, (_, index) => `${day(index)},Squat,5,100`)
    let posts = 0
    await page.route('**/api/import-workouts', async route => {
      if (++posts === 1) return route.continue()
      const saved = await route.fetch()
      expect(saved.ok()).toBe(true)
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Server unavailable."}' })
    })

    await page.goto('/history/import')
    await expect(page.getByText('Choose a CSV file')).toBeVisible({ timeout: 15_000 })
    await chooseFile(page, 'days.csv', `Date,Exercise,Reps,Weight (kg)\n${days.join('\n')}\n`)
    await expectedBrowserDiagnostics.allowing(
      'the second batch lost its successful response',
      (entry) => entry.kind === 'console' && entry.message.includes('500 (Internal Server Error)'),
      async () => {
        await Promise.all([
          page.waitForResponse(response => response.url().endsWith('/api/import-workouts') && response.status() === 500),
          page.getByRole('button', { name: 'Import 11 workouts' }).click(),
        ])
        await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible()
      },
    )
    await page.screenshot({ path: testInfo.outputPath('failed-batch.png') })
    await page.getByRole('button', { name: 'Undo import' }).click()
    await expect(page.getByRole('heading', { name: 'Import undone' })).toBeVisible({ timeout: 30_000 })
    await page.goto('/history')
    await expect(page.getByRole('button', { name: 'Import history from a file' })).toBeVisible()
  })
})
