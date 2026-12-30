import { File, Paths } from 'expo-file-system'
import { parseRestChange, type RunningRest } from '../../src/shared/workoutDisplay'

// Only the latest local Skip or extension belongs here. The workout journal stays independent.
let cached: RunningRest | null | undefined
const restFile = () => new File(Paths.cache, 'shear-rest.json')

export function readRestChange() {
  if (cached !== undefined) return cached
  try {
    const file = restFile()
    cached = file.exists ? parseRestChange(file.textSync()) : null
  } catch {
    cached = null
  }
  return cached
}

export function saveRestChange(change: RunningRest) {
  cached = change
  try {
    const file = restFile()
    if (!file.exists) file.create()
    file.write(JSON.stringify(change))
  } catch {
    // The running timer still works if the cache is unavailable.
  }
}
