import assert from 'node:assert/strict'
import test from 'node:test'
import { createReduceMotionStore } from './reduceMotionStore'

test('caches the resolved reduce-motion setting synchronously for later mounts while staying live on changes', async () => {
  let readCalls = 0
  let resolveInitial!: (value: boolean) => void
  let emitChange!: (value: boolean) => void
  const store = createReduceMotionStore({
    read: () => { readCalls += 1; return new Promise<boolean>((resolve) => { resolveInitial = resolve }) },
    subscribe: (listener) => { emitChange = listener; return () => undefined },
  })

  assert.equal(store.getSnapshot(), null)
  let notifications = 0
  const unsub1 = store.subscribe(() => { notifications += 1 })
  assert.equal(readCalls, 1)
  assert.equal(store.getSnapshot(), null)

  resolveInitial(false)
  assert.equal(await store.read(), false)
  assert.equal(store.getSnapshot(), false)
  assert.equal(notifications, 1)

  const unsub2 = store.subscribe(() => { notifications += 1 })
  assert.equal(readCalls, 1)
  assert.equal(store.getSnapshot(), false)

  emitChange(true)
  assert.equal(store.getSnapshot(), true)
  assert.equal(notifications, 3)

  emitChange(false)
  assert.equal(store.getSnapshot(), false)
  assert.equal(notifications, 5)
  unsub1()
  unsub2()
})

test('a live reduce-motion event arriving before the initial promise settles wins over the stale read', async () => {
  let resolveInitial!: (value: boolean) => void
  let emitChange!: (value: boolean) => void
  const store = createReduceMotionStore({
    read: () => new Promise<boolean>((resolve) => { resolveInitial = resolve }),
    subscribe: (listener) => { emitChange = listener; return () => undefined },
  })

  store.start()
  emitChange(true)
  assert.equal(store.getSnapshot(), true)

  resolveInitial(false)
  assert.equal(await store.read(), true)
  assert.equal(store.getSnapshot(), true)
})

test('a rejected initial read settles the snapshot to false and notifies subscribers', async () => {
  const store = createReduceMotionStore({
    read: () => Promise.reject(new Error('bridge unavailable')),
    subscribe: () => () => undefined,
  })
  let notifications = 0
  const unsub = store.subscribe(() => { notifications += 1 })
  assert.equal(await store.read(), false)
  assert.equal(store.getSnapshot(), false)
  assert.equal(notifications, 1)
  unsub()
})
