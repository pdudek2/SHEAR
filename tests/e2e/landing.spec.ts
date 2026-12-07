import AxeBuilder from '@axe-core/playwright'
import type { Locator } from '@playwright/test'
import { test, expect } from './fixtures'

const cut = (panel: Locator) => panel.locator('.train-fill-row[data-state="cut"]')

test.describe('Landing', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('shortens the example day by itself, stops when touched, and shortens a pasted plan without saving anything', async ({ page }) => {
    const firestore: string[] = []
    page.on('request', (request) => { if (/firestore\.googleapis\.com|(?:127\.0\.0\.1|localhost):8080\//.test(request.url())) firestore.push(request.url()) })
    await page.clock.install()
    await page.goto('/')
    const hero = page.getByRole('region', { name: 'Upper, today\'s version' })
    const time = (label: string) => hero.getByRole('radio', { name: label })
    await expect(time('Usual')).toBeChecked({ timeout: 15_000 })
    // The minutes the app offers for a 69-minute day.
    await expect(hero.getByRole('radio')).toHaveText(['Usual', '30 min', '20 min', '15 min', '10 min'])
    await expect(hero.getByText('~69 min')).toBeVisible()
    await expect(cut(hero)).toHaveCount(0)

    await page.clock.runFor(1_700)
    await expect(time('30 min')).toBeChecked()
    await expect(hero.getByText('~30 min')).toBeVisible()
    await expect(hero.getByText('9 of 22 sets')).toBeVisible()
    // Sets come off and one exercise is cut: nothing is grouped, and the cut row keeps its numbers under the strike.
    await expect(hero.locator('.train-fill-sets b')).toHaveText(['2', '2', '2', '1', '1', '1'])
    await expect(cut(hero).locator('span')).toHaveText(['Seated Cable Row', '3 × 10', '55 kg'])
    await expect(cut(hero).locator('span').nth(1)).toHaveCSS('text-decoration-line', 'line-through')
    await expect(hero.getByText(/Superset|Circuit|Skipped today/)).toHaveCount(0)
    await page.clock.runFor(2_900)
    await expect(time('Usual')).toBeChecked()

    await time('20 min').click()
    await page.clock.runFor(10_000)
    await expect(time('20 min')).toBeChecked()
    await expect(cut(hero)).toHaveCount(5)

    const note = page.getByRole('region', { name: 'push, today\'s version', exact: true })
    await expect(note.getByRole('radio', { name: '30 min' })).toBeChecked()
    await expect(cut(note).locator('span')).toHaveText(['Overhead Press', '3 × 8', '40 kg'])
    await expect(page.getByText(/Superset|Circuit|Skipped today/)).toHaveCount(0)
    await page.getByLabel('Your plan', { exact: true }).fill('Push\nWyciskanie na ławce 4x5 90\nFrench press 3x12 30\nWznosy bokiem 3x15 10\nPompki na poręczach 3x8\n\nPull\nMartwy ciąg 3x5 140\nPodciąganie 4x6')
    await page.getByRole('button', { name: 'Show my short day' }).click()
    const pasted = page.getByRole('region', { name: 'Push, today\'s version', exact: true })
    await expect(pasted.getByText('French press')).toBeVisible()
    await expect(pasted.getByRole('radio', { name: /min$/ }).first()).toBeVisible()
    await page.getByRole('radio', { name: 'Pull' }).click()
    await expect(page.getByRole('region', { name: 'Pull, today\'s version' }).getByText('Deadlift')).toBeVisible()
    expect(firestore).toEqual([])
  })

  test('shows the short day still when motion is reduced', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.install()
    await page.goto('/')
    const hero = page.getByRole('region', { name: 'Upper, today\'s version' })
    await expect(hero.getByRole('radio', { name: '30 min' })).toBeChecked({ timeout: 15_000 })
    await page.clock.runFor(10_000)
    await expect(hero.getByRole('radio', { name: '30 min' })).toBeChecked()
    await expect(cut(hero)).toHaveCount(1)
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    expect(violations.map((violation) => [violation.id, violation.nodes.flatMap((node) => node.target)])).toEqual([])
  })
})
