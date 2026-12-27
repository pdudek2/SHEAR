import { doc, getDoc, getDocFromServer } from 'firebase/firestore'
import { auth, db } from './firebase'

// A history entry can outlive a sign-out. Firestore shares the device cache across accounts.
export async function readOwnedDocument(collection: 'templates' | 'workouts', id: string, serverOnly = false) {
  const uid = auth.currentUser?.uid
  if (!uid) throw new Error('No active user session.')
  const ref = doc(db, collection, id)
  const snapshot = serverOnly ? await getDocFromServer(ref) : await getDoc(ref)
  if (auth.currentUser?.uid !== uid) throw new Error('The user account has changed.')
  if (!snapshot.exists()) {
    if (snapshot.metadata.fromCache) throw new Error('No connection. This data is not saved on this device yet.')
    return null
  }
  const data = snapshot.data()
  if (data.userId !== uid) throw new Error('This item is not available for the current account.')
  return { id: snapshot.id, data, fromCache: snapshot.metadata.fromCache }
}
