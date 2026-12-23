import { StyleSheet, View } from 'react-native'
import { colors } from './theme'

export function SetProgress({ exercises }: { exercises: { sets: { done?: boolean }[] }[] | { sets: { reps: number }[] }[] }) {
  return <View style={styles.row} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    {exercises.map(({ sets }, index) => {
      if (!sets.length) return null
      const done = sets.filter(set => !('done' in set) || set.done).length
      return <View key={index} style={[styles.track, { flex: sets.length }]}>
        <View style={{ width: `${100 * done / sets.length}%`, height: '100%', backgroundColor: done === sets.length ? colors.seam : colors.accent }} />
      </View>
    })}
  </View>
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 5, height: 3, marginHorizontal: 1 },
  track: { transform: [{ skewX: '-30deg' }], backgroundColor: colors.track },
})
