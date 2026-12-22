import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Animated, Easing, View } from 'react-native'
import Svg, { Path, Rect } from 'react-native-svg'
import { BRAND_MARK, BRAND_MARK_SLIP } from '../../src/shared/brandMark'
import { slipFrames } from './brandSlip'
import { colors } from './theme'

// Lucide-style strokes for the places that used text glyphs (⌄ ⌃ × ✓ ‹ › ＋).
const paths = {
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  'eye-off': 'm3 3 18 18M10 5q7-1 12 7l-3 4M6 6l-4 6q6 10 15 6M10 10a3 3 0 0 0 4 4',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 12v4M12 8h.01',
  calendar: 'M6 4h12a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM3 10h18M8 2v4m8-4v4',
  adjust: 'M2 7h4m5 0h11M2 17h11m5 0h4M6 5h5v4H6zM13 15h5v4h-5z',
  'chevron-down': 'm6 9 6 6 6-6',
  'chevron-up': 'm18 15-6-6-6 6',
  'chevron-left': 'm15 18-6-6 6-6',
  'chevron-right': 'm9 18 6-6-6-6',
  close: 'M18 6 6 18M6 6l12 12',
  clock: 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20M12 6v6l4 2',
  check: 'M20 6 9 17l-5-5',
  plus: 'M12 5v14M5 12h14',
  'arrow-left': 'M21 12H3m8-8-8 8 8 8',
  'arrow-right': 'M3 12h18m-8-8 8 8-8 8',
  'log-out': 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m5-13 5 5-5 5M8 12h12',
  'arrow-up-right': 'M6 18 18 6M6 6h12v12',
  'arrow-up-down': 'M7 20V4m-4 4 4-4 4 4M17 4v16m-4-4 4 4 4-4',
  copy: 'M6 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v2M11 9h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z',
  pencil: 'm15 5 4 4M4 16 17 3l4 4L8 20l-5 1Z',
  stop: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z',
  grip: 'M9 5h.2M15 5h.2M9 12h.2M15 12h.2M9 19h.2M15 19h.2',
  'arrow-up': 'M12 19V5M5 12l7-7 7 7',
  'arrow-left-right': 'M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4',
  minus: 'M5 12h14',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
  more: 'M4 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M18 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  paste: 'M15 2H9a1 1 0 0 0-1 1v2c0 .6.4 1 1 1h6c.6 0 1-.4 1-1V3c0-.6-.4-1-1-1ZM8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2M16 4h2a2 2 0 0 1 2 2v2M11 14h10m-4-4 4 4-4 4',
  share: 'M18 2a3 3 0 1 0 0 6a3 3 0 1 0 0-6M6 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6M18 16a3 3 0 1 0 0 6a3 3 0 1 0 0-6M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98',
} as const

export function Icon({ name, size = 16, color = colors.muted }: { name: keyof typeof paths; size?: number; color?: string }) {
  return <Svg accessibilityElementsHidden importantForAccessibility="no" width={size} height={size} viewBox="0 0 24 24">
    <Path d={paths[name]} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
}

// The SHEAR mark, same geometry as the web header and the app icon.
// `slip` plays the slip once, for a moment like a new record; reduced motion keeps the static mark.
export function BrandMark({ width = 20, slip = false }: { width?: number; slip?: boolean }) {
  if (slip) return <SlipBrandMark width={width} />
  return <Svg accessibilityElementsHidden importantForAccessibility="no" width={width} height={width * 480 / 540} viewBox={BRAND_MARK.viewBox}>
    <Path d={BRAND_MARK.upper} fill={colors.textStrong} />
    <Rect {...BRAND_MARK.cut} fill={colors.seam} />
    <Path d={BRAND_MARK.lower} fill={colors.textStrong} />
  </Svg>
}

const { times, cover, red, seam, clip } = BRAND_MARK_SLIP
const duration = times[times.length - 1]
const frames = slipFrames(BRAND_MARK_SLIP, Easing.bezier)

// Stacked layers so the native driver can move them: SVG props would need the JS thread, which is busy at startup.
function SlipBrandMark({ width }: { width: number }) {
  const [reduced, setReduced] = useState<boolean | null>(null)
  const progress = useRef(new Animated.Value(0)).current
  useEffect(() => {
    let mounted = true
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => { if (mounted) setReduced(value) })
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced)
    return () => { mounted = false; subscription.remove() }
  }, [])
  useEffect(() => {
    if (reduced !== false) return
    const animation = Animated.timing(progress, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: true })
    animation.start()
    return () => animation.stop()
  }, [reduced, progress])

  if (reduced) return <BrandMark width={width} />
  const scale = width / 540
  const height = width * 480 / 540
  const layer = { position: 'absolute', left: 0, top: 0, width, height } as const
  const slide = { transform: [{ translateX: progress.interpolate({ inputRange: frames.inputRange, outputRange: frames.outputRange.map((offset) => offset * scale) }) }] }
  const fade = (track: { times: readonly number[]; opacity: readonly number[] }) => ({ opacity: progress.interpolate({ inputRange: track.times.map((ms) => ms / duration), outputRange: [...track.opacity] }) })
  const seamCover = fade(cover)
  const seamRed = fade(red)
  const layerSvg = (children: React.ReactNode) => <Svg width={width} height={height} viewBox={BRAND_MARK.viewBox}>{children}</Svg>
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width, height }}>
    <View style={layer}>{layerSvg(<Path d={BRAND_MARK.lower} fill={colors.textStrong} />)}</View>
    {/* The seam moves with the upper part; clipped to the lower part's span (which starts at the left edge) it is their overlap. */}
    <View style={{ ...layer, overflow: 'hidden', width: clip.width * scale }}>
      <Animated.View style={[layer, slide]}>
        <Animated.View style={[layer, seamRed]}>{layerSvg(<Rect {...seam} fill={colors.seam} />)}</Animated.View>
        {/* Overlaps the halves by half a seam so the whole block shows no antialiased hairline. */}
        <Animated.View style={[layer, seamCover]}>{layerSvg(<Rect x={seam.x} y={seam.y - seam.height / 2} width={seam.width} height={seam.height * 2} fill={colors.textStrong} />)}</Animated.View>
      </Animated.View>
    </View>
    <Animated.View style={[layer, slide]}>{layerSvg(<Path d={BRAND_MARK.upper} fill={colors.textStrong} />)}</Animated.View>
  </View>
}
