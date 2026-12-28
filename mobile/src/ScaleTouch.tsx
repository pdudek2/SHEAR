import { requireNativeView } from 'expo'
import type { ViewProps } from 'react-native'
import Animated from 'react-native-reanimated'

// A finger on the scale, `at` dp from its left edge.
export interface Finger { finger: number; at: number; phase: 'move' | 'up' | 'cancel' }

// `onFinger` is a worklet; see mobile/modules/scale-touch.
export const ScaleTouch = Animated.createAnimatedComponent(requireNativeView<ViewProps & { onFinger?: (event: Finger) => void }>('ScaleTouch'))
