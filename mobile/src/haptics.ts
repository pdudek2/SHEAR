import { AndroidHaptics, performAndroidHapticsAsync } from 'expo-haptics'
import { Platform } from 'react-native'

// Android plays these through the view, so its touch-feedback setting decides; a phone without the effect stays silent.
const play = (effect: AndroidHaptics) => { void performAndroidHapticsAsync(effect).catch(() => undefined) }
const api = Number(Platform.Version)

export const timeTick = () => play(api >= 34 ? AndroidHaptics.Segment_Tick : AndroidHaptics.Clock_Tick)
// Call it once the set is saved on the device.
export const setLogged = () => play(api >= 30 ? AndroidHaptics.Confirm : AndroidHaptics.Context_Click)
