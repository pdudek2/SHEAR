import {
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore'
import { app } from './firebaseAuth'

export { auth } from './firebaseAuth'

export const db = initializeFirestore(app, {
  // WebKit can withhold the last fetch chunk until the next keep-alive (webkit.org/b/322545).
  ...('GestureEvent' in globalThis ? { useFetchStreams: false } : {}),
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
})

const emulatorState = globalThis as typeof globalThis & {
  __ironlogFirestoreEmulatorConnected?: boolean
}

if (
  import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true'
  && !emulatorState.__ironlogFirestoreEmulatorConnected
) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080)
  emulatorState.__ironlogFirestoreEmulatorConnected = true
}
