import { freshAccount } from './support/trainFixture'
import { test, expect } from './fixtures'

test.describe('Privacy and account deletion', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('the privacy policy is public and linked from sign-up', async ({ page }) => {
    await page.goto('/privacy')
    await expect(page.getByRole('heading', { name: 'Privacy policy', level: 1 })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Delete your account' })).toBeVisible()
    await expect(page.getByText(/SHEAR is run by Patryk Dudek/)).toBeVisible()

    await page.goto('/register')
    await page.getByLabel('Email').fill('draft@example.com')
    await page.getByLabel('Password', { exact: true }).fill('draft-only')
    await page.getByRole('link', { name: 'Privacy policy' }).click()
    await expect(page).toHaveURL('/privacy')
    await page.goBack()
    await expect(page.getByLabel('Email')).toHaveValue('draft@example.com')
    const password = page.getByLabel('Password', { exact: true })
    await expect(password).toHaveValue('draft-only')
    await expect(password).toHaveAttribute('type', 'password')
  })

  test('signing out with changes does not carry a profile into the next account', async ({ page, request }) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs fresh emulator accounts')
    await freshAccount(page, request, 'profile-a')
    await page.goto('/profile')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('7').click()
    await button('Account').click()
    await expect(page.getByRole('heading', { name: /^profile-a-.*@ironlog.local$/ })).toBeVisible()
    await button('Sign out').click()
    await button('Save and continue').click()
    await expect(page).toHaveURL(/\/login/)
    await freshAccount(page, request, 'profile-b')
    await page.goto('/profile')
    await expect(button('3')).toHaveAttribute('aria-pressed', 'true')
    await button('Account').click()
    await expect(page.getByRole('heading', { name: /^profile-b-.*@ironlog.local$/ })).toBeVisible()
    await page.getByRole('link', { name: 'Privacy policy' }).click()
    await expect(page).toHaveURL('/privacy')
  })

  test('deleting the account asks for the password, removes the account and clears this browser', async ({ page, request, expectedBrowserDiagnostics }) => {
    test.skip(process.env.E2E_BACKEND !== 'emulator', 'Needs a fresh emulator account')
    const email = `delete-${Date.now()}-${Math.round(Math.random() * 1e6)}@ironlog.local`
    const password = process.env.TEST_PASSWORD!
    const signUp = await request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key', { data: { email, password, returnSecureToken: true } })
    expect(signUp.ok()).toBe(true)
    const uid = (await signUp.json()).localId as string

    await page.goto('/login')
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page).toHaveURL('/onboarding', { timeout: 20_000 })
    await page.getByLabel('Name').fill('Delete E2E')
    await page.getByRole('button', { name: 'Save profile' }).click()
    await page.waitForURL('/dashboard', { timeout: 20_000 })
    await page.getByRole('button', { name: /Try a starter plan/ }).click()
    await page.getByRole('button', { name: 'Use the starter plan' }).click()
    await expect(page.getByRole('button', { name: 'Start workout · Day A' })).toBeVisible({ timeout: 15_000 })
    await page.evaluate((id) => {
      localStorage.setItem(`ironlog:workout-closure:${id}`, '{}')
      localStorage.setItem('ironlog:workout-closure:someone-else', '{}')
    }, uid)

    await page.goto('/profile')
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    await expect(page.getByRole('link', { name: /Send feedback/ })).toHaveAttribute('href', /^mailto:shear\.app@proton\.me\?subject=SHEAR%20feedback/)
    await page.getByRole('button', { name: 'Delete account' }).click()
    const sheet = page.getByRole('dialog', { name: 'Delete account' })
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect(sheet).toBeHidden()
    await page.getByRole('button', { name: 'Profile', exact: true }).click()
    await page.getByRole('button', { name: '7', exact: true }).click()
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    await page.getByRole('button', { name: 'Delete account' }).click()
    await page.getByRole('button', { name: 'Discard changes' }).click()
    await sheet.getByLabel('Password').fill('wrong-password')
    await expectedBrowserDiagnostics.allowing(
      'the wrong password refused on purpose',
      (entry) => entry.kind === 'console' && entry.message.includes('400 (Bad Request)'),
      async () => {
        await sheet.getByRole('button', { name: 'Delete account' }).click()
        await expect(sheet.getByRole('alert')).toHaveText('Wrong password.', { timeout: 15_000 })
      },
    )
    await expect(page).toHaveURL('/profile')

    await sheet.getByLabel('Password').fill(password)
    await expectedBrowserDiagnostics.allowing(
      'deletion stops Firestore and closes its channel',
      (entry) => entry.kind === 'requestfailed' && entry.message === 'net::ERR_ABORTED'
        && entry.url?.startsWith('http://127.0.0.1:8080/google.firestore.v1.Firestore/Listen/channel?') === true
        && new URL(entry.url).searchParams.get('TYPE') === 'terminate',
      async () => {
        await sheet.getByRole('button', { name: 'Delete account' }).click()
        await expect(page).toHaveURL(/\/login\?deleted=1$/, { timeout: 30_000 })
      },
    )
    await expect(page.getByText('Your account has been deleted.')).toBeVisible()

    expect(await page.evaluate((id) => [localStorage.getItem(`ironlog:workout-closure:${id}`), localStorage.getItem('ironlog:workout-closure:someone-else')], uid)).toEqual([null, '{}'])
    const lookup = await request.post('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key', { data: { email, password, returnSecureToken: true } })
    expect(lookup.ok()).toBe(false)
    const templates = await request.get(`http://127.0.0.1:8080/v1/projects/demo-ironlog/databases/(default)/documents/templates`, { headers: { Authorization: 'Bearer owner' } })
    const documents = ((await templates.json()).documents ?? []) as { fields?: { userId?: { stringValue?: string } } }[]
    expect(documents.filter((doc) => doc.fields?.userId?.stringValue === uid)).toEqual([])
  })
})
