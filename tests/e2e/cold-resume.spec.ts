import type { Page } from '@playwright/test'
import { test, expect } from './fixtures'
import { expectAppReady } from './support/appReady'

const FIRESTORE = 'firestore/[DEFAULT]/demo-ironlog/'

// Firestore's own record of the tab that owns the connection; `next` replaces it.
const leaseOwner = (page: Page, next?: string) => page.evaluate(({ name, next }) => new Promise<string | null>((resolve, reject) => {
  const open = indexedDB.open(name)
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const transaction = open.result.transaction('owner', 'readwrite')
    const owners = transaction.objectStore('owner')
    if (next) owners.put({ ownerId: next, allowTabSynchronization: true, leaseTimestampMs: Date.now() }, 'owner')
    const owner = owners.get('owner')
    transaction.oncomplete = () => { open.result.close(); resolve(owner.result?.ownerId ?? null) }
  }
}), { name: `${FIRESTORE}main`, next })

// The SDK can collect the marker before the page is ready. Observe the write from the other tab.
const watchRetirement = (page: Page, owner: string) => page.evaluateHandle((key) => {
  const marker = { seen: false }
  window.addEventListener('storage', (event) => {
    if (event.key === key && event.newValue !== null) marker.seen = true
  })
  return marker
}, `firestore_zombie_${FIRESTORE}_${owner}`)

test('a start after a killed browser does not wait for the dead tab\'s lease', async ({ page, context, browserName }) => {
  const streams: string[] = []
  page.on('request', request => {
    if (request.method() === 'GET' && new URL(request.url()).pathname.endsWith('/Listen/channel')) {
      streams.push(request.resourceType())
    }
  })
  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')
  expect(streams).toContain(browserName === 'webkit' ? 'xhr' : 'fetch')
  const previous = await leaseOwner(page)
  expect(previous).not.toBeNull()
  // An abrupt exit can persist the lease in IndexedDB but lose the last localStorage writes.
  await page.goto('/app-icon-source.svg')
  await page.evaluate((prefix) => {
    for (const key of Object.keys(localStorage)) {
      if (key.includes(prefix)) localStorage.removeItem(key)
    }
  }, FIRESTORE)
  // Keep the abandoned lease valid until the replacement takes over.
  const takeover = new Date()
  await page.clock.setFixedTime(takeover)
  expect(await leaseOwner(page, previous!)).toBe(previous)
  const marker = await watchRetirement(page, previous!)
  const reopened = await context.newPage()
  await reopened.goto('/profile')
  await expectAppReady(reopened, '/profile')
  expect(await reopened.evaluate(() => Date.now())).toBe(takeover.getTime())
  expect(await marker.evaluate(state => state.seen)).toBe(true)
  const current = await leaseOwner(reopened)
  expect(current).not.toBeNull()
  expect(current).not.toBe(previous)
})

for (const legacy of [false, true]) {
  test(`a live tab ${legacy ? 'without' : 'with'} Web Locks keeps its connection`, async ({ page, context }) => {
    if (legacy) await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
    await page.goto('/dashboard')
    await expectAppReady(page, '/dashboard')
    const owner = await leaseOwner(page)
    expect(owner).not.toBeNull()
    const marker = await watchRetirement(page, owner!)
    const second = await context.newPage()
    await second.goto('/dashboard')
    await expectAppReady(second, '/dashboard')
    expect(await marker.evaluate(state => state.seen)).toBe(false)
    expect(await leaseOwner(second)).toBe(owner)
  })
}
