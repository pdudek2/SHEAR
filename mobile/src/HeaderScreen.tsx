import { StyleSheet, View, type ViewProps } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'

import { colors } from './theme'
import { touchHandlers } from './touch'

export function HeaderScreen({ children, barColor = colors.surface, ...props }: Pick<ViewProps, 'children' | 'pointerEvents' | 'onStartShouldSetResponderCapture'> & { barColor?: string }) {
  // SafeAreaView learns its inset only after attaching, so a new screen's first frames would sit under the status bar.
  const { top } = useSafeAreaInsets()
  return <View style={{ flex: 1, backgroundColor: barColor, paddingTop: top }} {...props} {...touchHandlers}>
    <StatusBar style="light" />
    <View style={styles.content}>{children}</View>
  </View>
}

const styles = StyleSheet.create({
  content: { flex: 1, backgroundColor: colors.background },
})
