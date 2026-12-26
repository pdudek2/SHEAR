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

const markedGone = (page: Page, owner: string) => page.evaluate((key) => localStorage.getItem(key) !== null, `firestore_zombie_${FIRESTORE}_${owner}`)

test('a start after a killed browser does not wait for the dead tab\'s lease', async ({ page }) => {
  await page.goto('/dashboard')
  await expectAppReady(page, '/dashboard')
  const previous = await leaseOwner(page)
  expect(previous).not.toBeNull()
  const key = `firestore_clients_${FIRESTORE}_${previous}`
  const state = await page.evaluate(key => localStorage.getItem(key), key)
  expect(state).not.toBeNull()
  // Same origin without the app, so no running Firestore loses its lease to the planted one.
  await page.goto('/app-icon-source.svg')
  await page.evaluate(([key, state]) => localStorage.setItem(key, state), [key, state!])
  expect(await leaseOwner(page, previous!)).toBe(previous)
  await page.goto('/profile')
  await expectAppReady(page, '/profile')
  expect(await markedGone(page, previous!)).toBe(true)
  expect(await leaseOwner(page)).not.toBe(previous)
})

for (const legacy of [false, true]) {
  test(`a live tab ${legacy ? 'without' : 'with'} Web Locks keeps its connection`, async ({ page, context }) => {
    if (legacy) await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
    await page.goto('/dashboard')
    await expectAppReady(page, '/dashboard')
    const owner = await leaseOwner(page)
    expect(owner).not.toBeNull()
    const second = await context.newPage()
    await second.goto('/dashboard')
    await expectAppReady(second, '/dashboard')
    expect(await markedGone(second, owner!)).toBe(false)
    expect(await leaseOwner(second)).toBe(owner)
  })
}
