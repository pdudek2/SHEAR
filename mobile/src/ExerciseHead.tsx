import { useContext, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import Svg, { Circle } from 'react-native-svg'
import { workoutMove } from '../../src/shared/workoutPress'
import { TODAY_MOTION } from '../../src/shared/motion'
import { glide } from './glide'
import { boxIn, Moving, SetMotionContext } from './setMotion'
import { colors } from './theme'
import { EXERCISE_ROW } from './trainFit'

const CLOSED_SIZE = 17
const OPEN = 60
const MORE = 44
const NAME_RIGHT = 38
export const LIST_PADDING = 20

function MoreButton({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
    <Svg width={20} height={20} viewBox="0 0 24 24">{[5, 12, 19].map((cx) => <Circle key={cx} cx={cx} cy={12} r={1} fill="none" stroke={colors.muted} strokeWidth={2} />)}</Svg>
  </Pressable>
}

// Both names stay full-size over the same table. Changing the member must not move any row.
export function GroupMemberHead({ ref, letter, name, current, onPress, onMore }: {
  ref?: Ref<View>; letter: string; name: string; current: boolean; onPress: () => void; onMore: () => void
}) {
  return <View ref={ref} collapsable={false} style={styles.member}>
    <Pressable accessibilityRole={current ? 'header' : 'button'} accessibilityLabel={`${letter}, ${name}`} accessibilityState={{ selected: current }}
      onPress={current ? undefined : workoutMove(onPress)} style={({ pressed }) => [styles.pick, pressed && !current && styles.pressed]}>
      <Text style={styles.letter}>{letter}</Text>
      <Text textBreakStrategy="simple" numberOfLines={3} adjustsFontSizeToFit minimumFontScale={0.85}
        style={[styles.name, styles.memberName, !current && styles.done]}>{name}</Text>
    </Pressable>
    <MoreButton label={`More for ${name}`} onPress={onMore} />
  </View>
}

// An exercise's name in the list. Closed, it is the same text scaled down to a row, so opening makes it grow from where it stood.
export function ExerciseHead({ ref, name, open, done = false, status, label, onPress, onMore }: {
  ref?: Ref<View>; name: string; open: boolean; done?: boolean; status?: ReactNode; label: string
  onPress: () => void; onMore?: () => void
}) {
  const motion = useContext(SetMotionContext)
  const { width, fontScale } = useWindowDimensions()
  const tight = width / fontScale < 340
  const title = name.length > 19 ? (tight ? styles.tight : styles.long) : (tight ? styles.long : styles.name)
  const small = CLOSED_SIZE / title.fontSize
  const box = useRef<View>(null)
  const text = useRef<Text>(null)
  const [height, setHeight] = useState(title.lineHeight * fontScale)
  useLayoutEffect(() => {
    const next = box.current && text.current ? boxIn(text.current as unknown as View, box.current)?.height : 0
    if (next && next !== height) setHeight(next)
  }, [name, open, width, fontScale, height])

  const row = Math.max(EXERCISE_ROW, Math.ceil(height * small) + 8)
  const top = Math.max(8, (OPEN - height) / 2)
  const rise = row / 2 - top - height / 2
  const listWidth = width - 2 * LIST_PADDING
  const beside = Math.min(154, listWidth * 0.41)
  const closedWidth = (listWidth - beside - 8) / small
  const grown = useSharedValue(open ? 1 : 0)
  useLayoutEffect(() => {
    const to = open ? 1 : 0
    grown.value = motion === 'off' ? to : glide(to, TODAY_MOTION.rows, { near: 0.001 })
    // Only opening and closing start it; a change of `motion` alone leaves it where it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, grown])
  const size = useAnimatedStyle(() => ({
    transform: [{ translateY: interpolate(grown.value, [0, 1], [rise, 0]) }, { scale: interpolate(grown.value, [0, 1], [small, 1]) }],
  }), [rise, small])

  return <View ref={ref} collapsable={false}>
    <Pressable accessibilityRole={open ? 'header' : 'button'} accessibilityLabel={label} onPress={open ? undefined : workoutMove(onPress)}
      style={({ pressed }) => [open ? [styles.open, { paddingTop: top }] : { height: row }, pressed && !open && styles.pressed]}>
      <Animated.View style={[open ? styles.title : [styles.closedTitle, { top, width: closedWidth }], styles.fromLeft, size]}>
        <View ref={box} collapsable={false}>
          <Text ref={text} textBreakStrategy="simple" numberOfLines={open ? 3 : 2} adjustsFontSizeToFit={open} minimumFontScale={0.85}
            style={[styles.name, title, !open && [styles.closed, { letterSpacing: -0.5 / small }], !open && done && styles.done]}>
            {name}
          </Text>
        </View>
      </Animated.View>
      {!open && status && <Moving row pointerEvents="none" style={[styles.status, { height: row, maxWidth: beside }]}>{status}</Moving>}
    </Pressable>
    {onMore && <Moving row style={[styles.moreAt, { top: top + (height - MORE) / 2 }]}><MoreButton label={`More for ${name}`} onPress={onMore} /></Moving>}
  </View>
}

const styles = StyleSheet.create({
  open: { minHeight: OPEN, paddingBottom: 6 },
  title: { marginRight: NAME_RIGHT },
  closedTitle: { left: 0, position: 'absolute' },
  fromLeft: { transformOrigin: 'left center' },
  name: { color: colors.text, fontFamily: 'InstrumentSans_700Bold', fontSize: 39, letterSpacing: -1.95, lineHeight: 46 },
  long: { fontSize: 29, letterSpacing: -1.2, lineHeight: 34 },
  tight: { fontSize: 24, letterSpacing: -1, lineHeight: 28 },
  closed: { fontFamily: 'InstrumentSans_600SemiBold' },
  done: { color: colors.muted },
  member: { flexDirection: 'row', alignItems: 'flex-start', marginRight: -12 },
  pick: { flex: 1, flexDirection: 'row', minHeight: MORE, paddingVertical: 6 },
  memberName: { flex: 1, fontSize: 26, lineHeight: 32, letterSpacing: -1.1 },
  letter: { width: 25, fontSize: 16, lineHeight: 32, color: colors.muted, fontFamily: 'InstrumentSans_500Medium' },
  status: { alignItems: 'center', flexDirection: 'row', gap: 8, position: 'absolute', right: 0, top: 0 },
  moreAt: { position: 'absolute', right: -12 },
  more: { alignItems: 'center', borderRadius: 10, height: MORE, justifyContent: 'center', width: MORE },
  pressed: { opacity: 0.72 },
})
