import { expect, type Locator, type Page } from '@playwright/test'

export async function expectFullyInViewport(page: Page, locator: Locator, label: string) {
  const box = await locator.boundingBox()
  const viewport = page.viewportSize()
  expect(box, `${label} should be visible`).not.toBeNull()
  expect(viewport, 'Viewport should be available').not.toBeNull()
  expect(box!.x, `${label} left edge`).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width, `${label} right edge`).toBeLessThanOrEqual(viewport!.width)

  const lifecycleBar = page.locator('.workout-session-top')
  const panel = page.locator('.workout-set-panel')
  const insidePanel = await locator.evaluate((element) => element.closest('.workout-set-panel') !== null)
  let visibleTop = 0
  let visibleBottom = viewport!.height

  if (await lifecycleBar.isVisible().catch(() => false)) {
    const lifecycleBox = await lifecycleBar.boundingBox()
    expect(lifecycleBox, 'Lifecycle bar should have a bounding box when visible').not.toBeNull()
    visibleTop = Math.max(visibleTop, Math.ceil(lifecycleBox!.y + lifecycleBox!.height))
  }

  if (!insidePanel && await panel.isVisible().catch(() => false)) {
    const panelBox = await panel.boundingBox()
    expect(panelBox, 'Set panel should have a bounding box when visible').not.toBeNull()
    visibleBottom = Math.min(visibleBottom, Math.floor(panelBox!.y))
  }

  expect(box!.y, `${label} top edge`).toBeGreaterThanOrEqual(visibleTop)
  expect(box!.y + box!.height, `${label} bottom edge`).toBeLessThanOrEqual(visibleBottom)
}

export async function setVisualViewportBottomInset(page: Page, bottomInset: number): Promise<void> {
  await page.evaluate((inset) => {
    const viewport = window.visualViewport
    if (!viewport) throw new Error('visualViewport is required for this mobile contract')
    Object.defineProperty(viewport, 'height', {
      configurable: true,
      value: window.innerHeight - inset,
    })
    window.dispatchEvent(new Event('resize'))
    viewport.dispatchEvent(new Event('resize'))
  }, bottomInset)
  await page.evaluate(() => new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
  }))
}

export async function restoreVisualViewportHeight(page: Page): Promise<void> {
  await page.evaluate(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    Reflect.deleteProperty(viewport, 'height')
    window.dispatchEvent(new Event('resize'))
    viewport.dispatchEvent(new Event('resize'))
  })
}
