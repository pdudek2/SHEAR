import { getPersistentCacheIndexManager } from 'firebase/firestore'
import { openDB } from 'idb'
import { db } from './firebase'

// Firestore 12 can wait 4–9 s for a killed tab. Only retire a client that held our
// exclusive lock itself. Older tabs and other Firestore clients never register.
export async function retireDeadFirestoreTab(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // The index manager initializes the SDK client ID without starting the first read.
    if (!navigator.locks || !getPersistentCacheIndexManager(db)) return
    const clientId = (db as { _firestoreClient?: { clientId?: string } })._firestoreClient?.clientId
    if (!clientId) return
    const prefix = `firestore/${db.app.name}/${db.app.options.projectId}/`
    await new Promise<void>((ready) => {
      timer = setTimeout(() => {
        timer = undefined
        ready()
      }, 500)
      void navigator.locks.request(`shear-tab:${prefix}`, { ifAvailable: true }, async (lock) => {
        if (!lock || timer === undefined) return ready()
        try {
          const previous = await registerClient(prefix, clientId)
          if (previous && previous !== clientId && await ownsLease(prefix, previous) && timer !== undefined) {
            localStorage.setItem(`firestore_zombie_${prefix}_${previous}`, String(Date.now()))
          }
        } catch {
          // Even if inspection failed, our ID may already be registered. Keep the lock.
        }
        ready()
        return new Promise<never>(() => undefined)
      }).catch(() => ready())
    })
  } catch {
    // When storage or locks are unavailable Firestore manages the lease as usual.
  } finally {
    clearTimeout(timer)
  }
}

// localStorage can lose the last writes on SIGKILL. Commit the ID before Firestore takes its lease.
async function registerClient(prefix: string, clientId: string): Promise<string | null> {
  const tabs = await openDB('shear-tabs', 1, {
    upgrade(database) { database.createObjectStore('clients') },
  })
  try {
    const tx = tabs.transaction('clients', 'readwrite', { durability: 'strict' })
    const [previous] = await Promise.all([tx.store.get(prefix), tx.store.put(clientId, prefix), tx.done])
    return typeof previous === 'string' ? previous : null
  } finally {
    tabs.close()
  }
}

async function ownsLease(prefix: string, clientId: string): Promise<boolean> {
  const cache = await openDB(`${prefix}main`, undefined, {
    // Only the SDK may initialize its database.
    upgrade(_database, _old, _next, transaction) {
      void transaction.done.catch(() => {})
      transaction.abort()
    },
  })
  try {
    const owner = await cache.get('owner', 'owner')
    return owner?.ownerId === clientId
  } finally {
    cache.close()
  }
}
