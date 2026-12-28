import AxeBuilder from '@axe-core/playwright'
import type { Locator } from '@playwright/test'
import { test, expect } from './fixtures'

// A row keeps a hidden copy of itself on the other side of the line, so only what shows counts.
const cut = (panel: Locator) => panel.locator('.train-fill-row[data-state="cut"]').filter({ visible: true })
const kept = (panel: Locator) => panel.locator('.train-fill-row:not([data-state])').filter({ visible: true })
const count = (panel: Locator) => panel.locator('.landing-today-head p')

test.describe('Landing', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('shortens the example day by itself and stops when touched', async ({ page }) => {
    // The clock below draws every frame it passes, and the light is slow to draw on a machine without a graphics card.
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => unknown
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
        return args[0] === 'webgl' ? null : original.apply(this, args)
      } as typeof HTMLCanvasElement.prototype.getContext
    })
    await page.clock.install()
    await page.goto('/')
    const hero = page.getByRole('region', { name: 'Upper, today\'s version' })
    const time = (min: number) => hero.getByRole('radio', { name: `${min} minutes` })
    await expect(time(70)).toBeChecked({ timeout: 15_000 })
    expect(await hero.getByRole('radio').evaluateAll((radios) => radios.map((radio) => radio.getAttribute('aria-label')))).toEqual(['15 minutes', '20 minutes', '30 minutes', '70 minutes'])
    await expect(count(hero)).toHaveText('22 sets', { useInnerText: true })
    await expect(cut(hero)).toHaveCount(0)

    await page.clock.runFor(5_500)
    await expect(time(30)).toBeChecked()
    await expect(count(hero)).toHaveText('9 of 22 sets', { useInnerText: true })
    // Sets come off and one exercise is cut: the cut row keeps its numbers under the strike.
    await expect(kept(hero).locator('.train-fill-sets b').filter({ visible: true })).toHaveText(['2', '2', '2', '1', '1', '1'])
    await expect(cut(hero).locator('span')).toHaveText(['Seated Cable Row', '3 × 10', '55 kg'])
    await expect(cut(hero).locator('span').nth(1)).toHaveCSS('text-decoration-line', 'line-through')
    await page.clock.runFor(4_500)
    await expect(time(70)).toBeChecked()

    await time(20).click()
    await page.clock.runFor(4_500)
    await expect(time(20)).toBeChecked()
    await expect(cut(hero)).toHaveCount(3)
  })

  test('shortens a pasted plan without saving anything', async ({ page }) => {
    const firestore: string[] = []
    page.on('request', (request) => { if (/firestore\.googleapis\.com|(?:127\.0\.0\.1|localhost):8080\//.test(request.url())) firestore.push(request.url()) })
    await page.goto('/')
    const plan = page.getByLabel('Your plan', { exact: true })
    await plan.fill('Push\nWyciskanie na ławce 4x5 90\nFrench press 3x12 30\nWznosy bokiem 3x15 10\nPompki na poręczach 3x8\n\nPull\nMartwy ciąg 3x5 140\nPodciąganie 4x6')
    // Clicking during the focus animation lets Playwright scroll the sticky form out of view.
    await expect(page.locator('.landing-plan')).toHaveCSS('opacity', '1')
    await page.getByRole('button', { name: 'Show my short day' }).click()
    const pasted = page.getByRole('region', { name: 'Push, today\'s version', exact: true })
    await expect(kept(pasted).filter({ hasText: 'French press' })).toBeVisible()
    await expect(pasted.getByRole('radio', { name: '30 minutes' })).toBeChecked()
    await page.getByRole('radio', { name: 'Pull' }).click()
    await expect(kept(page.getByRole('region', { name: 'Pull, today\'s version' })).filter({ hasText: 'Deadlift' })).toBeVisible()
    expect(firestore).toEqual([])
  })

  test('the scroll shortens the day, logs it and ends at the way in', async ({ page }) => {
    await page.goto('/')
    const hero = page.getByRole('region', { name: 'Upper, today\'s version' })
    await expect(hero.getByRole('radio', { name: '70 minutes' })).toBeChecked({ timeout: 15_000 })
    const to = (part: string, way: number) => page.locator(part).evaluate((element, share) => {
      window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top + (element.clientHeight - window.innerHeight) * share)
    }, way)
    await to('.landing-scene:has(.landing-hero)', 0.86)
    await expect(hero.getByRole('radio', { name: '15 minutes' })).toBeChecked()
    await expect(cut(hero)).toHaveCount(6)
    await to('.landing-scene:has(.landing-logging)', 0.82)
    await expect(page.getByRole('button', { name: 'Finish workout' })).toBeVisible()
    await to('.landing-close', 1)
    await page.locator('.landing-close').getByRole('link', { name: 'Create account' }).click()
    await expect(page).toHaveURL('/register')
  })

  test('on a phone the first swipe already shortens the day and nothing is cut off at the top', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await page.goto('/')
    const hero = page.getByRole('region', { name: 'Upper, today\'s version' })
    await expect(hero.getByRole('radio', { name: '30 minutes' })).toBeChecked({ timeout: 15_000 })
    await page.evaluate(() => window.scrollTo(0, window.innerHeight * 0.45))
    await expect(hero.getByRole('radio', { name: '20 minutes' })).toBeChecked()
    await expect(page.getByRole('link', { name: 'SHEAR' })).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.landing-hero').getByRole('link', { name: 'Create account' })).toBeInViewport({ ratio: 1 })
  })

  test('shows a still picture while the graphics are gone and draws the room again after', async ({ page }) => {
    await page.goto('/')
    const room = page.locator('.door-light')
    const canvas = room.locator('canvas').first()
    await expect(canvas).toBeVisible({ timeout: 15_000 })
    const graphics = await canvas.evaluateHandle((element: HTMLCanvasElement) => element.getContext('webgl')!.getExtension('WEBGL_lose_context')!)
    await graphics.evaluate((extension) => extension.loseContext())
    await expect(room).toHaveAttribute('data-failed', 'true')
    await expect(canvas).toBeHidden()
    await graphics.evaluate((extension) => extension.restoreContext())
    await expect(room).not.toHaveAttribute('data-failed')
    await expect(canvas).toBeVisible()
  })

  test('a long pasted day reads from its first line and goes along from the last button', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 })
    await page.goto('/')
    const long = ['Long', ...Array.from({ length: 5 }, () => ['Bench press 3x8 80', 'Squat 3x5 100', 'Deadlift 3x5 140', 'Lateral raise 3x15 10']).flat()].join('\n')
    await page.getByLabel('Your plan', { exact: true }).fill(long)
    await expect(page.locator('.landing-plan')).toHaveCSS('opacity', '1')
    await page.getByRole('button', { name: 'Show my short day' }).click()
    const pasted = page.getByRole('region', { name: 'Long, today\'s version' })
    await expect(pasted.getByRole('radio').first()).toBeInViewport()
    await expect(pasted.getByRole('radio').first()).toHaveCSS('visibility', 'visible')
    await expect(pasted.getByRole('heading')).toBeInViewport()

    await page.locator('.landing-close').getByRole('link', { name: 'Create account' }).focus()
    await page.locator('.landing-close').getByRole('link', { name: 'Create account' }).click()
    await expect(page).toHaveURL('/register')
    await page.goBack()
    await expect(page.getByLabel('Your plan', { exact: true })).toHaveValue(long)
  })

  test('shows the short day still, and the scroll logs nothing, when motion is reduced', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install()
    await page.goto('/')
    const hero = page.getByRole('region', { name: 'Upper, today\'s version' })
    await expect(hero.getByRole('radio', { name: '30 minutes' })).toBeChecked({ timeout: 15_000 })
    await page.clock.runFor(10_000)
    await expect(hero.getByRole('radio', { name: '30 minutes' })).toBeChecked()
    await expect(cut(hero)).toHaveCount(1)
    await page.locator('.landing-close').scrollIntoViewIfNeeded()
    await expect(page.getByRole('button', { name: 'Log set 1 for Bench Press' })).toBeAttached()
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(violations.map((violation) => [violation.id, violation.nodes.flatMap((node) => node.target)])).toEqual([])
  })
})
