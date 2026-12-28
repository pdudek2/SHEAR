import { requireNativeView } from 'expo'
import type { ViewProps } from 'react-native'

const NativeScreenSwap = requireNativeView<ViewProps>('ScreenSwap')

// Rendered next to the root stack; see mobile/modules/screen-swap.
export function ScreenSwap() {
  return <NativeScreenSwap collapsable={false} style={{ position: 'absolute', width: 0, height: 0 }} />
}
