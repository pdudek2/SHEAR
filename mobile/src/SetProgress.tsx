import { StyleSheet, View } from 'react-native'
import Animated, { cubicBezier } from 'react-native-reanimated'
import { EASE } from '../../src/shared/motion'
import { colors } from './theme'
import { useReduceMotion } from './useReduceMotion'

const ease = cubicBezier(...EASE.out)

export function SetProgress({ exercises }: { exercises: { sets: { done?: boolean }[] }[] | { sets: { reps: number }[] }[] }) {
  const transitionDuration = useReduceMotion() === false ? 320 : 0
  return <View style={styles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {exercises.map(({ sets }, index) => {
      if (!sets.length) return null
      const done = sets.filter(set => !('done' in set) || set.done).length
      return <View key={index} style={[styles.track, { flex: sets.length }]}>
        <Animated.View style={[styles.fill, { transform: [{ scaleX: done / sets.length }], backgroundColor: done === sets.length ? colors.seam : colors.accent, transitionProperty: 'transform', transitionDuration, transitionTimingFunction: ease }]} />
      </View>
    })}
  </View>
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 5, height: 3, marginHorizontal: 1 },
  track: { transform: [{ skewX: '-30deg' }], backgroundColor: colors.track },
  fill: { height: '100%', transformOrigin: 'left center' },
})
