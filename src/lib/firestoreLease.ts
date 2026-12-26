import { getPersistentCacheIndexManager } from 'firebase/firestore'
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
    const key = `shear-tab:${prefix}`
    await new Promise<void>((ready) => {
      timer = setTimeout(() => { timer = undefined; ready() }, 500)
      void navigator.locks.request(key, { ifAvailable: true }, (lock) => {
        if (!lock || timer === undefined) return ready()
        const previous = localStorage.getItem(key)
        localStorage.setItem(key, clientId)
        if (previous && previous !== clientId && localStorage.getItem(`firestore_clients_${prefix}_${previous}`)) {
          localStorage.setItem(`firestore_zombie_${prefix}_${previous}`, String(Date.now()))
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
