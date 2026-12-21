import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'

import { colors } from './theme'

export function HeaderScreen({ children }: { children: ReactNode }) {
  return <SafeAreaView edges={['top']} style={styles.frame}>
    <StatusBar style="light" />
    <View style={styles.content}>{children}</View>
  </SafeAreaView>
}

const styles = StyleSheet.create({
  frame: { flex: 1, backgroundColor: colors.surface },
  content: { flex: 1, backgroundColor: colors.background },
})
