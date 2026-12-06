import { expect, type Locator, type Page } from '../fixtures'
import { expectAppReady } from './appReady'

export interface Taps { count: number }

// Every task starts on Train, loaded and unscrolled.
export async function atTop(page: Page): Promise<void> {
  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
}

// One counted tap. The target must be whole on the screen as it stands, with nothing over its centre:
// Playwright's click would scroll to it, which a person has to do themselves.
export async function tap(target: Locator, taps: Taps): Promise<void> {
  await expect(target).toBeInViewport({ ratio: 1 })
  // A sheet that is closing can still cover the target for a few frames.
  await expect.poll(() => target.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return top !== null && element.contains(top)
  }), { message: 'something covers the tap target' }).toBe(true)
  await target.click()
  taps.count += 1
}
