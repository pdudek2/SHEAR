import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from './fixtures'
import { expectAppReady } from './support/appReady'
import { installMockAiRuntime } from './support/mockAiStream'
import { assertLocalQaEmulators } from '../../scripts/qaSafety'

const AUTH_EMULATOR = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1'
const KEY_A = 'sk-ant-test-only-isolation-persisted-account-a'

async function openCoach(page: Page, projectName: string) {
  const navigation = page.getByRole('navigation', {
    name: projectName === 'mobile' ? 'Bottom navigation' : 'Main navigation',
  })
  await navigation.getByRole('button', { name: 'Coach', exact: true }).click()
  await expectAppReady(page, '/chat')
}

async function logout(page: Page) {
  await page.getByRole('button', { name: 'Profile', exact: true }).click()
  await expectAppReady(page, '/profile')
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expectAppReady(page, '/login')
}

test('isolates OpenRouter keys through A → logout → B → A without adopting legacy storage', async ({
  page, context, request, cleanup, expectedBrowserDiagnostics,
}, testInfo) => {
  test.setTimeout(60_000)
  assertLocalQaEmulators(process.env)
  const emailA = process.env.TEST_EMAIL
  const passwordA = process.env.TEST_PASSWORD
  if (!emailA || !passwordA) throw new Error('Seeded emulator account credentials are required.')
  const emailB = `ai-key-isolation-${randomUUID()}@ironlog.local`
  const passwordB = 'ironlog-isolation-test-only'
  const escapedAiRequests: string[] = []
  await context.route(/\/api\/|api\.openrouter\.com/, async (route) => {
    // Reading the shared-key allowance carries no key; answer it as a server without a shared key.
    if (new URL(route.request().url()).pathname === '/api/ai-models' && route.request().postData() === '{"quota":true}') {
      await route.fulfill({ json: { used: 0, limit: 20, resetAt: '2026-11-17T00:00:00.000Z', shared: false } })
      return
    }
    escapedAiRequests.push(route.request().url())
    await route.abort('blockedbyclient')
  })

  await expectedBrowserDiagnostics.during('Firestore channel cancellation across explicit auth changes', (entry) => {
    if (entry.kind !== 'requestfailed' || entry.message !== 'net::ERR_ABORTED' || !entry.url) return false
    const url = new URL(entry.url)
    return url.origin === 'http://127.0.0.1:8080'
      && /^\/google\.firestore\.v1\.Firestore\/(Listen|Write)\/channel$/.test(url.pathname)
  }, async () => {
  await page.goto('/chat')
  await expectAppReady(page, '/chat')
  await page.waitForFunction(() => Boolean(window.__ironlogEmulatorTestBridge?.readAuthenticatedUid()))
  const uidA = await page.evaluate(() => window.__ironlogEmulatorTestBridge!.readAuthenticatedUid()!)
  await page.evaluate(() => window.localStorage.setItem('ironlog.openrouterApiKey', 'sk-ant-test-only-unowned-legacy'))
  await page.reload()
  await expectAppReady(page, '/chat')
  await expect(page.getByText('Ask Coach about your training', { exact: true })).toBeVisible()
  expect(await page.evaluate((uid) => ({
    legacy: window.localStorage.getItem('ironlog.openrouterApiKey'),
    account: window.localStorage.getItem(`ironlog.openrouterApiKey:${uid}`),
  }), uidA)).toEqual({ legacy: null, account: null })

  await installMockAiRuntime(page, [])
  await page.goto('/chat')
  await expectAppReady(page, '/chat')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByLabel('Your key', { exact: true }).fill(KEY_A)
  await page.getByRole('button', { name: 'Update key', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'OpenRouter model' })).toBeEnabled()
  expect(await page.evaluate((uid) => window.localStorage.getItem(`ironlog.openrouterApiKey:${uid}`), uidA)).toBe(KEY_A)

  // Use real auth and UI navigation; the mock never overwrites an existing account key.
  await logout(page)
  await page.getByRole('link', { name: 'Create account', exact: true }).click()
  await expect(page).toHaveURL('/register')
  await expect(page.getByRole('heading', { name: 'Create account', exact: true })).toBeVisible()
  await page.getByLabel('Email', { exact: true }).fill(emailB)
  await page.getByLabel('Password', { exact: true }).fill(passwordB)
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue(emailB)
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue(passwordB)
  const [registrationResponse] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url())
      return response.request().method() === 'POST'
        && url.origin === 'http://127.0.0.1:9099'
        && url.pathname === '/identitytoolkit.googleapis.com/v1/accounts:signUp'
    }),
    page.getByRole('button', { name: 'Create account', exact: true }).click(),
  ])
  expect(registrationResponse.ok()).toBe(true)
  const { idToken, localId: uidB } = await registrationResponse.json() as { idToken: string; localId: string }
  cleanup.add('remove isolated emulator profile and account B', async () => {
    assertLocalQaEmulators(process.env)
    const profile = await request.delete(
      `http://127.0.0.1:8080/v1/projects/demo-ironlog/databases/(default)/documents/users/${encodeURIComponent(uidB)}`,
      { headers: { Authorization: 'Bearer owner' } },
    )
    const account = await request.post(`${AUTH_EMULATOR}/accounts:delete?key=demo-api-key`, { data: { idToken } })
    expect(profile.ok() || profile.status() === 404).toBe(true)
    expect(account.ok()).toBe(true)
  })
  await expect(page.getByRole('heading', { name: 'Set up your profile' })).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('Izolacja klucza B')
  await page.getByRole('button', { name: 'Save profile', exact: true }).click()
  await expectAppReady(page, '/dashboard')
  await openCoach(page, testInfo.project.name)
  await expect.poll(() => page.evaluate(() => window.__ironlogEmulatorTestBridge?.readAuthenticatedUid())).toBe(uidB)
  // B runs on the shared allowance, never on A's key.
  await expect(page.getByText('20 of 20 left today')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('account-b-key-gate.png'), fullPage: true })
  await page.getByRole('button', { name: 'More Coach options' }).click()
  await page.getByRole('button', { name: 'Use your own OpenRouter key', exact: true }).click()
  await expect(page.getByLabel('Your key', { exact: true })).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Remove locally stored key' })).toBeDisabled()
  expect(await page.evaluate((uid) => window.localStorage.getItem(`ironlog.openrouterApiKey:${uid}`), uidB)).toBeNull()

  await logout(page)
  await page.getByLabel('Email', { exact: true }).fill(emailA)
  await page.getByLabel('Password', { exact: true }).fill(passwordA)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expectAppReady(page, '/dashboard')
  await openCoach(page, testInfo.project.name)
  await expect.poll(() => page.evaluate(() => window.__ironlogEmulatorTestBridge?.readAuthenticatedUid())).toBe(uidA)
  await expect(page.getByRole('textbox', { name: 'Message AI Coach' })).toBeEnabled()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByLabel('Your key', { exact: true })).toHaveValue(KEY_A)
  await expect(page.getByLabel('Your key', { exact: true })).toHaveAttribute('type', 'password')
  await page.screenshot({ path: testInfo.outputPath('account-a-key-restored.png'), fullPage: true })
  expect(escapedAiRequests).toEqual([])
  })
})
