import { test, expect, type Page } from './fixtures'
import { expectAppReady } from './support/appReady'
import { installMockAiRuntime, type MockAiAttempt } from './support/mockAiStream'

/**
 * Chat E2E tests use a browser-local NDJSON runtime for AI lifecycle coverage.
 * No OpenRouter request or test API key leaves the browser context.
 */

const QUESTION = 'Czy progresuję?'
const LONG_ASSISTANT_RESPONSE = Array.from({ length: 18 }, (_, index) => (
  `## Blok ${index + 1}\n\n${'To jest dłuższy akapit o decyzjach treningowych, regeneracji i progresji. '.repeat(6)}`
)).join('\n\n')
const MARKDOWN_LIST_RESPONSE = [
  '## Plan na dziś',
  '',
  '- Bench',
  '- Squat',
  '',
  '1. Warm-up',
  '2. Work set',
].join('\n')
const DESKTOP_GEOMETRY_VIEWPORT = { width: 1440, height: 900 }
const MOBILE_GEOMETRY_VIEWPORT = { width: 393, height: 852 }

async function openChatWithMock(page: Page, attempts: MockAiAttempt[]) {
  await installMockAiRuntime(page, attempts)
  await page.goto('/chat')
  await expectAppReady(page, '/chat')
  await expect(page.getByRole('textbox', { name: 'Message AI Coach' })).toBeEnabled()
}

async function sendQuestion(page: Page) {
  await page.getByRole('textbox', { name: 'Message AI Coach' }).fill(QUESTION)
  await page.getByRole('button', { name: 'Send' }).click()
}

async function expectAbortCount(page: Page, count: number) {
  await expect.poll(() => page.evaluate(() => (
    window as typeof window & { __ironlogMockAiAbortCount?: number }
  ).__ironlogMockAiAbortCount ?? 0)).toBe(count)
}

async function setGeometryViewport(page: Page, projectName: string) {
  await page.setViewportSize(projectName === 'mobile' ? MOBILE_GEOMETRY_VIEWPORT : DESKTOP_GEOMETRY_VIEWPORT)
}

test.describe('Chat UI', () => {
  test('a user without a key asks Coach on the shared key and sees the allowance count down', async ({ page }) => {
    await installMockAiRuntime(page, [{ frames: [{ delayMs: 0, frame: { type: 'chunk', text: 'Tak, progresujesz.' } }, { delayMs: 0, frame: { type: 'done' } }] }], { sharedKey: true })
    await page.goto('/chat')
    await expectAppReady(page, '/chat')
    await page.getByRole('button', { name: 'Data shared with AI' }).click()
    await expect(page.getByText(/sends your question, profile, check-ins, workouts and records to OpenRouter/)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByText('20 of 20 left today')).toBeVisible()
    await sendQuestion(page)
    await expect(page.getByText('Tak, progresujesz.')).toBeVisible()
    await expect(page.getByText('19 of 20 left today')).toBeVisible()

    await page.getByRole('button', { name: 'More Coach options' }).click()
    await page.getByRole('button', { name: 'Use your own OpenRouter key' }).click()
    await page.getByLabel('Your key', { exact: true }).fill('sk-or-test-only-own-browser-key')
    await page.getByRole('button', { name: 'Save key' }).click()
    await expect(page.getByText(/left today/)).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: 'Message AI Coach' })).toBeEnabled()
  })

  test('a spent allowance locks the composer until the reset, and a plan needs 5 units', async ({ page, expectedBrowserDiagnostics }) => {
    const resetAt = new Date(Date.now() + 3_600_000).toISOString()
    await installMockAiRuntime(page, [{ kind: 'error', status: 429, message: "Today's Coach limit is used up.", code: 'daily-limit', resetAt }], { sharedKey: true, used: 17 })
    await page.goto('/chat')
    await expectAppReady(page, '/chat')
    await expect(page.getByText('3 of 20 left today')).toBeVisible()
    await page.getByRole('group', { name: 'AI Coach mode' }).getByRole('button', { name: /^New plan/ }).click()
    await expect(page.getByRole('button', { name: 'Generate plan' })).toBeDisabled()
    await page.getByRole('button', { name: /^Chat/ }).click()

    await expectedBrowserDiagnostics.allowing(
      'the allowance refused on purpose',
      (entry) => entry.kind === 'console' && entry.message.includes('429'),
      async () => {
        await sendQuestion(page)
        await expect(page.getByRole('alert')).toContainText("Today's Coach limit is used up. It resets at")
      },
    )
    await expect(page.getByRole('textbox', { name: 'Message AI Coach' })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Retry AI response' })).toHaveCount(0)
  })

  test('chat page loads without console errors', async ({ page }) => {
    await page.goto('/chat')
    await expectAppReady(page, '/chat')

    await page.screenshot({ path: 'test-results/chat-loaded.png' })

  })

  test('AiKeyPanel is visible and shows correct empty state', async ({ page }) => {
    await page.goto('/chat')
    await expectAppReady(page, '/chat')

    const keyGate = page.locator('.coach-key-gate')
    await expect(keyGate).toBeVisible({ timeout: 5_000 })
    await expect(keyGate.getByText('Ask Coach about your training', { exact: true })).toBeVisible()
    await expect(page.locator('.ai-key-panel')).toHaveCount(0)

    await page.getByRole('button', { name: 'Use your own OpenRouter key' }).click()
    await expect(keyGate).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()

    await expect(page.getByPlaceholder('Paste OpenRouter API key')).toBeVisible({ timeout: 5_000 })
    await expect(page.getByText('Stored locally · sent through SHEAR to OpenRouter only for each request.', { exact: true }))
      .toBeVisible({ timeout: 5_000 })

    await expect(page.getByRole('button', { name: 'Remove locally stored key' }))
      .toBeDisabled()

    await page.screenshot({ path: 'test-results/chat-key-panel.png' })
  })

  test('message input stays out of the read-only state without API key', async ({ page }) => {
    await page.goto('/chat')
    await expectAppReady(page, '/chat')

    await expect(page.getByText('Ask Coach about your training', { exact: true })).toBeVisible({ timeout: 5_000 })
    await expect(page.getByRole('textbox', { name: 'Message AI Coach' })).toHaveCount(0)

    await page.screenshot({ path: 'test-results/chat-disabled-input.png' })
  })

  test('no-key chat uses the available width without stacking cards', async ({ page }, testInfo) => {
    await setGeometryViewport(page, testInfo.project.name)
    await page.goto('/chat')
    await expectAppReady(page, '/chat')

    const gate = page.locator('.coach-key-gate')
    const main = page.locator('.coach-main-flow')
    const chatPanel = page.locator('.coach-chat-panel')

    await expect(page.locator('.coach-workspace-grid')).toHaveAttribute('data-has-rail', 'false')
    await expect(page.locator('.ai-key-panel')).toHaveCount(0)

    const [mainBox, gateBox, chatBox] = await Promise.all([main, gate, chatPanel].map((locator) => locator.boundingBox()))
    expect(mainBox).not.toBeNull()
    expect(gateBox).not.toBeNull()
    expect(chatBox).not.toBeNull()

    const gateCenter = (gateBox!.x + gateBox!.width) / 2
    const chatCenter = (chatBox!.x + chatBox!.width) / 2

    expect(Math.abs(gateCenter - chatCenter)).toBeLessThanOrEqual(1)
    expect(gateBox!.x).toBeGreaterThanOrEqual(mainBox!.x - 1)
    expect(chatBox!.x).toBeGreaterThanOrEqual(mainBox!.x - 1)
    expect(gateBox!.x + gateBox!.width).toBeLessThanOrEqual(mainBox!.x + mainBox!.width + 1)
    expect(chatBox!.x + chatBox!.width).toBeLessThanOrEqual(mainBox!.x + mainBox!.width + 1)

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1)
  })

  test('configured geometry keeps the composer visible at load', async ({ page }, testInfo) => {
    await setGeometryViewport(page, testInfo.project.name)
    await openChatWithMock(page, [{
      frames: [
        { delayMs: 20, frame: { type: 'chunk', text: LONG_ASSISTANT_RESPONSE } },
        { delayMs: 20, frame: { type: 'done' } },
      ],
    }])

    await sendQuestion(page)
    await expect(page.locator('.coach-message[data-role="assistant"] .chat-markdown').first()).toContainText('Blok 1')

    const composer = page.locator('.coach-composer')
    await expect(composer).toBeInViewport()

    if (testInfo.project.name === 'mobile') {
      const sendBox = await page.getByRole('button', { name: 'Send' }).boundingBox()
      const bottomNavBox = await page.getByRole('navigation', { name: 'Bottom navigation' }).boundingBox()
      expect(sendBox).not.toBeNull()
      expect(bottomNavBox).not.toBeNull()
      expect(sendBox!.y + sendBox!.height).toBeLessThanOrEqual(bottomNavBox!.y + 1)
    }

    const measure = await page.locator('.coach-message[data-role="assistant"] .chat-markdown')
      .first()
      .evaluate((element) => element.getBoundingClientRect().width)
    expect(measure).toBeLessThanOrEqual(760)

    // The conversation scrolls with the page; the composer stays docked.
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    const composerBoxBeforeScroll = await composer.boundingBox()
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    const composerBoxAfterScroll = await composer.boundingBox()
    expect(composerBoxBeforeScroll).not.toBeNull()
    expect(composerBoxAfterScroll).not.toBeNull()
    expect(Math.abs(composerBoxAfterScroll!.y - composerBoxBeforeScroll!.y)).toBeLessThanOrEqual(1)
  })

  test('configured geometry keeps the composer visible after a failure state', async ({ page }, testInfo) => {
    await setGeometryViewport(page, testInfo.project.name)
    await openChatWithMock(page, [{
      kind: 'error',
      status: 503,
      message: 'Could not load context. Try again.',
    }])

    await sendQuestion(page)
    await expect(page.getByRole('alert')).toContainText('Could not load context.')

    const composer = page.locator('.coach-composer')
    await expect(composer).toBeInViewport()

    if (testInfo.project.name === 'mobile') {
      const sendBox = await page.getByRole('button', { name: 'Send' }).boundingBox()
      const bottomNavBox = await page.getByRole('navigation', { name: 'Bottom navigation' }).boundingBox()
      expect(sendBox).not.toBeNull()
      expect(bottomNavBox).not.toBeNull()
      expect(sendBox!.y + sendBox!.height).toBeLessThanOrEqual(bottomNavBox!.y + 1)
    }
  })

  test('Markdown lists keep visible markers', async ({ page }, testInfo) => {
    await setGeometryViewport(page, testInfo.project.name)
    await openChatWithMock(page, [{
      frames: [
        { delayMs: 20, frame: { type: 'chunk', text: MARKDOWN_LIST_RESPONSE } },
        { delayMs: 20, frame: { type: 'done' } },
      ],
    }])

    await sendQuestion(page)

    const markdown = page.locator('.coach-message[data-role="assistant"] .chat-markdown').first()
    await expect(markdown).toContainText('Plan na dziś')
    await expect(markdown.locator('li').first()).toBeVisible()
    await expect(markdown.locator('ul').first()).toHaveCSS('list-style-type', 'disc')
    await expect(markdown.locator('ol').first()).toHaveCSS('list-style-type', 'decimal')
  })

  test('can switch between conversation and plan workspaces', async ({ page }) => {
    await openChatWithMock(page, [])

    await expect(page.getByRole('textbox', { name: 'Message AI Coach' })).toBeVisible({ timeout: 5_000 })
    await expect(page.getByRole('button', { name: 'Reset' })).toHaveCount(0)

    const modeSwitch = page.locator('.coach-mode-switch')
    const planBtn = modeSwitch.getByRole('button', { name: /^New plan/i })
    await expect(planBtn).toBeVisible({ timeout: 5_000 })
    await planBtn.click()

    await expect(page.getByRole('heading', { name: 'Workout brief' })).toBeVisible({ timeout: 5_000 })

    await page.screenshot({ path: 'test-results/chat-generator.png' })

    const conversationBtn = modeSwitch.getByRole('button', { name: /^Chat/i })
    await conversationBtn.click()
    await expect(page.getByRole('textbox', { name: 'Message AI Coach' })).toBeVisible({ timeout: 5_000 })
  })

  test('mock runtime rejects invalid AI request contracts without consuming an attempt', async ({ page }) => {
    await openChatWithMock(page, [{
      frames: [
        { delayMs: 20, frame: { type: 'chunk', text: 'Pełna response' } },
        { delayMs: 20, frame: { type: 'done' } },
      ],
    }])

    const contractResults = await page.evaluate(async () => {
      const jsonHeaders = {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      }
      const cases: Array<[string, RequestInit]> = [
        ['/api/ai-models', { method: 'GET' }],
        ['/api/ai-models', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: 'test-only-key' }),
        }],
        ['/api/ai-models', {
          method: 'POST',
          headers: { Authorization: 'Bearer test-token', 'Content-Type': 'text/plain' },
          body: JSON.stringify({ apiKey: 'test-only-key' }),
        }],
        ['/api/ai-models', { method: 'POST', headers: jsonHeaders, body: '{' }],
        ['/api/ai-models', { method: 'POST', headers: jsonHeaders, body: '{}' }],
        ['/api/ai-chat', { method: 'GET' }],
        ['/api/ai-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: 'test-only-key', model: 'claude-test', messages: [] }),
        }],
        ['/api/ai-chat', {
          method: 'POST',
          headers: { Authorization: 'Bearer test-token', 'Content-Type': 'text/plain' },
          body: JSON.stringify({ apiKey: 'test-only-key', model: 'claude-test', messages: [] }),
        }],
        ['/api/ai-chat', { method: 'POST', headers: jsonHeaders, body: '{' }],
        ['/api/ai-chat', {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            apiKey: 'test-only-key',
            model: 'claude-test',
            messages: [{ role: 'system', content: 'invalid role' }],
          }),
        }],
      ]

      return Promise.all(cases.map(async ([url, init]) => {
        try {
          await fetch(url, init)
          return 'resolved'
        } catch (error) {
          return error instanceof Error ? error.message : 'non-error rejection'
        }
      }))
    })

    expect(contractResults).toEqual([
      'Mock AI request contract violation: /api/ai-models requires POST.',
      'Mock AI request contract violation: /api/ai-models requires Bearer authorization.',
      'Mock AI request contract violation: /api/ai-models requires application/json Content-Type.',
      'Mock AI request contract violation: /api/ai-models requires valid JSON.',
      'Mock AI request contract violation: /api/ai-models requires body { apiKey }.',
      'Mock AI request contract violation: /api/ai-chat requires POST.',
      'Mock AI request contract violation: /api/ai-chat requires Bearer authorization.',
      'Mock AI request contract violation: /api/ai-chat requires application/json Content-Type.',
      'Mock AI request contract violation: /api/ai-chat requires valid JSON.',
      'Mock AI request contract violation: /api/ai-chat requires body { apiKey, model, messages }.',
    ])

    await sendQuestion(page)
    await expect(page.getByText('Pełna response', { exact: true })).toBeVisible()
  })

  test('attaches limited context to the completed answer', async ({ page }) => {
    await openChatWithMock(page, [{
      contextHeader: 'limited;unavailable=readiness,records',
      frames: [
        { delayMs: 20, frame: { type: 'chunk', text: 'Response z częściowym kontekstem' } },
        { delayMs: 20, frame: { type: 'done' } },
      ],
    }])

    await sendQuestion(page)
    await expect(page.getByRole('status')).toContainText(
      'Response was created with some data unavailable: readiness and records.',
    )
    await expect(page.getByText('Response z częściowym kontekstem', { exact: true })).toBeVisible()
  })

  test('attaches limited context to the generated plan preview', async ({ page }) => {
    await installMockAiRuntime(page, [{
      kind: 'plan',
      contextHeader: 'limited;unavailable=profile,workouts',
      plan: {
        name: 'Plan testowy',
        summary: 'Plan z ograniczonym kontekstem',
        days: [{ name: 'Upper', exercises: [] }],
      },
    }])
    await page.goto('/chat')
    await expectAppReady(page, '/chat')
    await page.getByRole('group', { name: 'AI Coach mode' })
      .getByRole('button', { name: /^New plan/ }).click()
    await page.getByRole('textbox', { name: 'Plan goal' }).fill('Budowa siły')
    await page.getByRole('button', { name: 'Generate plan' }).click()

    await expect(page.getByRole('heading', { name: 'Plan testowy' })).toBeVisible()
    await expect(page.getByRole('status')).toContainText(
      'Plan was created with some data unavailable: profile and workouts.',
    )
  })

  test('retries after total context failure without duplicating the question', async ({ page }) => {
    await openChatWithMock(page, [
      { kind: 'error', status: 503, message: 'Could not load context. Try again.' },
      {
        frames: [
          { delayMs: 20, frame: { type: 'chunk', text: 'Response po ponowieniu' } },
          { delayMs: 20, frame: { type: 'done' } },
        ],
      },
    ])

    await sendQuestion(page)
    await expect(page.getByRole('alert')).toContainText('Could not load context.')
    await page.getByRole('button', { name: 'Retry AI response' }).click()

    await expect(page.getByText('Response po ponowieniu', { exact: true })).toBeVisible()
    await expect(page.getByText(QUESTION, { exact: true })).toHaveCount(1)
  })

  test('removes a partial answer and exposes retry after a stream error', async ({ page }) => {
    await openChatWithMock(page, [{
      frames: [
        { delayMs: 20, frame: { type: 'chunk', text: 'Częściowa response' } },
        { delayMs: 150, frame: { type: 'error', message: 'Połączenie zostało zerwane.' } },
      ],
    }])

    await sendQuestion(page)
    await expect(page.getByText('Częściowa response', { exact: true })).toBeVisible()
    await expect(page.getByText('Częściowa response', { exact: true })).toHaveCount(0)
    await expect(page.getByText(QUESTION, { exact: true })).toHaveCount(1)

    const alert = page.getByRole('alert')
    await expect(alert).toContainText('Połączenie zostało zerwane.')
    const retry = page.getByRole('button', { name: 'Retry AI response' })
    await expect(retry).toBeVisible()
    await retry.focus()
    await expect(retry).toBeFocused()
    await page.screenshot({ path: 'test-results/chat-stream-failed.png', fullPage: true })
  })

  test('aborts on mode switch and retries without duplicating the question', async ({ page }) => {
    await openChatWithMock(page, [
      {
        frames: [{ delayMs: 20, frame: { type: 'chunk', text: 'Częściowa response' } }],
        holdOpen: true,
      },
      {
        frames: [
          { delayMs: 20, frame: { type: 'chunk', text: 'Pełna response' } },
          { delayMs: 20, frame: { type: 'done' } },
        ],
      },
    ])

    await sendQuestion(page)
    await expect(page.getByText('Częściowa response', { exact: true })).toBeVisible()

    const modeSwitch = page.getByRole('group', { name: 'AI Coach mode' })
    await modeSwitch.getByRole('button', { name: /^New plan/i }).click()
    await expectAbortCount(page, 1)
    await expect(page.getByRole('heading', { name: 'Workout brief' })).toBeVisible()

    await modeSwitch.getByRole('button', { name: /^Chat/i }).click()
    await expect(page.getByRole('status')).toContainText('Generation stopped')
    await expect(page.getByText('Częściowa response', { exact: true })).toHaveCount(0)
    await page.screenshot({ path: 'test-results/chat-stream-interrupted.png', fullPage: true })

    await expect(page.getByText(QUESTION, { exact: true })).toHaveCount(1)
    await page.getByRole('button', { name: 'Retry AI response' }).click()
    await expect(page.getByText('Pełna response', { exact: true })).toBeVisible()
    await expect(page.getByText(QUESTION, { exact: true })).toHaveCount(1)
  })

  // The mock cancels its pending frames on abort, so a late chunk is covered by ChatPageStreamLifecycle unit tests.
  test('aborts the stream on Reset and clears the conversation', async ({ page }) => {
    await openChatWithMock(page, [{
      frames: [
        { delayMs: 20, frame: { type: 'chunk', text: 'Częściowa response' } },
      ],
      holdOpen: true,
    }])

    await sendQuestion(page)
    await expect(page.getByText('Częściowa response', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'More Coach options' }).click()
    await page.getByRole('button', { name: 'Reset conversation' }).click()
    await expectAbortCount(page, 1)

    await expect(page.getByLabel('Chat with AI Coach')
      .getByText('Ask a question or choose a shortcut.', { exact: true })).toBeVisible()
    await expect(page.getByText(QUESTION, { exact: true })).toHaveCount(0)
    await expect(page.getByText('Częściowa response', { exact: true })).toHaveCount(0)
  })
})
