import { StyleSheet, View, type ViewProps } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'

import { colors } from './theme'

export function HeaderScreen({ children, barColor = colors.surface, pointerEvents }: Pick<ViewProps, 'children' | 'pointerEvents'> & { barColor?: string }) {
  return <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: barColor }} pointerEvents={pointerEvents}>
    <StatusBar style="light" />
    <View style={styles.content}>{children}</View>
  </SafeAreaView>
}

const styles = StyleSheet.create({
  content: { flex: 1, backgroundColor: colors.background },
})
