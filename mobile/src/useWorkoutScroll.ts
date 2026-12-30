import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, ScrollView, View } from 'react-native'
import { TODAY_MOTION } from '../../src/shared/motion'
import { boxIn, type Anchor, type SetMotion } from './setMotion'
import { addedSetScroll, offsetAfterLayout, openedExerciseScroll, outOfSight } from './trainFit'

const { settle } = TODAY_MOTION
// How much of the name may be cut off before the header takes over.
const NAME_CUT = 0.32

function heightOf(view: Pick<View, 'measure'>): number {
  let measured = 0
  view.measure((_x, _y, _w, height) => { measured = height })
  return measured
}

type Add = { button: View; block: string }

// Keeps the open exercise in view. Every move of the list goes through its anchor, never `scrollTo`: Android would run that
// before the commit it belongs to, and a list already gliding would add the rest of its way to it.
export function useWorkoutScroll({ focused, motionOn, keyboardOpen, sessionId, block, exercise, set, rows, panel }: {
  focused: boolean; motionOn: boolean; keyboardOpen: boolean; sessionId: string | undefined
  // The open exercise, or the group it is in; the exercise and the set the panel edits; everything whose coming and going moves rows.
  block: string; exercise: string | null; set: string | null; rows: string
  // Changes whenever the set panel may take another height.
  panel: unknown
}) {
  const scroll = useRef<ScrollView>(null)
  const content = useRef<View>(null!)
  const anchor = useRef<Anchor>(null)
  const list = useRef<View>(null)
  const openBlock = useRef<View>(null)
  const name = useRef<View>(null)
  const row = useRef<View>(null)
  const [nameAway, setNameAway] = useState(false)
  // Room under a list that gets shorter while it glides, or Android would pull it back to its new end at once.
  const [room, setRoom] = useState({ height: 0 })
  const offset = useRef(0)
  const viewport = useRef(0)
  const contentHeight = useRef(0)
  // While the list glides, where it will rest.
  const goal = useRef({ y: 0, until: 0 })
  const placed = useRef<{ sessionId?: string; block: string; row: View | null } | null>(null)
  const beforeLift = useRef<number | null>(null)
  const dragged = useRef<string | null>(null)
  const scrolledAway = useRef<View | null>(null)
  const adding = useRef<Add | null>(null)
  const [addDone, setAddDone] = useState<Add | null>(null)
  // Where Add set left the list; it stays there until the current set or the height of the list changes.
  const addHold = useRef<{ row: View; viewport: number } | null>(null)
  const frame = useRef<number | null>(null)

  const resting = useCallback(() => (Date.now() < goal.current.until ? goal.current.y : offset.current), [])
  const move = useCallback((from: number, to: number, glides: boolean) => {
    if (Date.now() < goal.current.until) goal.current.y = to
    if (to === from) return
    if (glides) {
      goal.current = { y: to, until: Date.now() + settle }
    } else {
      goal.current.until = 0
      offset.current = to
    }
    anchor.current?.push(to - from, glides)
  }, [])

  // Measures the layout being committed, whatever is still on its way on screen.
  const show = useCallback(() => {
    const inner = content.current
    const native = scroll.current?.getNativeScrollRef()
    if (!inner || !native || !list.current || !openBlock.current || !name.current) return
    const height = heightOf(native)
    const all = boxIn(list.current, inner)
    const whole = boxIn(openBlock.current, inner)
    const head = boxIn(name.current, inner)
    if (!height || !all || !whole || !head) return
    const current = row.current && boxIn(row.current, inner)
    const end = all.y + all.height
    const first = placed.current?.sessionId !== sessionId
    const opens = first || placed.current?.block !== block
    const sameRow = !opens && placed.current?.row === row.current
    placed.current = { sessionId, block, row: row.current }
    const glides = motionOn && !first
    const hold = addHold.current
    const held = !!hold && hold.row === row.current && Math.abs(hold.viewport - height) < 1
    if (!held) addHold.current = null
    viewport.current = height

    const from = glides ? Math.max(0, Math.min(resting(), contentHeight.current - height)) : offsetAfterLayout(resting(), height, contentHeight.current, end)
    if (!sameRow || held) beforeLift.current = null
    const fits = (at: number) => current && current.y >= at && current.y + current.height <= at + height
    // Give the keyboard's space back to the same row, unless the user moved the list.
    const restore = beforeLift.current !== null && fits(beforeLift.current) ? beforeLift.current : null
    if (restore !== null) beforeLift.current = null
    let to = Math.max(0, Math.min(restore ?? from, end - height))
    const wanted = current && !held && scrolledAway.current !== row.current && !fits(to)
    if (wanted && sameRow) beforeLift.current ??= from
    // Without a set to do, the whole exercise is what was asked for, as far as it fits under its name.
    if (opens || wanted) to = openedExerciseScroll(first ? end : from, height, end, head, current ? current.y + current.height : Math.min(whole.y + whole.height, head.y + height - 5))
    move(from, to, glides)
    if (glides) {
      const reach = Math.max(from, offset.current) + height
      setRoom((now) => (reach > Math.max(end, height) + 1 ? { height: reach } : now.height ? { height: 0 } : now))
    }
    setNameAway(outOfSight(to, height, head, NAME_CUT))
  }, [sessionId, block, motionOn, move, resting])
  const latestShow = useRef(show)
  latestShow.current = show

  const cancel = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
  }, [])
  const reveal = useCallback(() => {
    frame.current ??= requestAnimationFrame(() => {
      frame.current = null
      latestShow.current()
    })
  }, [])
  useEffect(() => {
    if (!room.height) return
    const timer = setTimeout(() => setRoom({ height: 0 }), settle + 80)
    return () => clearTimeout(timer)
  }, [room])
  useEffect(() => {
    if (!focused) return
    reveal()
    return () => {
      cancel()
      dragged.current = null
      scrolledAway.current = null
      adding.current = null
      addHold.current = null
    }
  }, [focused, reveal, cancel])

  useLayoutEffect(() => {
    dragged.current = null
  }, [sessionId, block])

  // A change opens in place in its first frame. A screen still being laid out or coming back waits for the frame above.
  useLayoutEffect(() => {
    if (focused && viewport.current && adding.current?.block !== block) latestShow.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, block, exercise, set, rows])

  // Runs in every commit in which an Add set or Add round changes the rows or the panel, so the button never leaves the screen between the new rows and the scroll.
  useLayoutEffect(() => {
    const add = adding.current
    if (add === addDone) adding.current = null
    const inner = content.current
    const native = scroll.current?.getNativeScrollRef()
    if (!add || add.block !== block || !inner || !native) return
    const button = boxIn(add.button, inner)
    const height = heightOf(native)
    if (!button || !height) return
    const from = resting()
    const to = addedSetScroll(from, height, button)
    viewport.current = height
    addHold.current = row.current && { row: row.current, viewport: height }
    if (to === null) return
    const current = row.current && boxIn(row.current, inner)
    const head = name.current && boxIn(name.current, inner)
    if (!keyboardOpen) scrolledAway.current = current && outOfSight(to, height, current) ? row.current : null
    // Keep the same spring on the list and the button. Removing it after a glide can leave the native scroll at the old offset.
    move(from, to, motionOn)
    if (head) setNameAway(outOfSight(to, height, head, NAME_CUT))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block, set, rows, panel, addDone, move, resting])

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offset.current = event.nativeEvent.contentOffset.y
    const inner = content.current
    // The move itself has already said what will be in sight.
    if (!inner || Date.now() < goal.current.until) return
    const head = name.current && boxIn(name.current, inner)
    if (head) setNameAway(outOfSight(offset.current, viewport.current, head, NAME_CUT))
    const current = row.current && boxIn(row.current, inner)
    if (current && dragged.current === block) scrolledAway.current = outOfSight(offset.current, viewport.current, current) ? row.current : null
  }, [block])
  const onScrollBeginDrag = useCallback(() => {
    cancel()
    beforeLift.current = null
    adding.current = null
    addHold.current = null
    goal.current.until = 0
    dragged.current = block
  }, [block, cancel])
  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    if (viewport.current === nativeEvent.layout.height) return
    viewport.current = nativeEvent.layout.height
    reveal()
  }, [reveal])
  const onContentSizeChange = useCallback((_width: number, height: number) => { contentHeight.current = height }, [])

  const motion: SetMotion = motionOn ? 'slide' : 'off'
  return {
    anchor, nameAway, motion, reveal, room: room.height,
    refs: { list, block: openBlock, name, row },
    scrollProps: { ref: scroll, innerViewRef: content, onScroll, onScrollBeginDrag, onLayout, onContentSizeChange },
    // Between the two the list follows the button of Add set.
    startAdd: (button: View | null) => (adding.current = button && { button, block }),
    endAdd: setAddDone,
  }
}
