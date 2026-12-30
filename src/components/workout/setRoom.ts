import { EASE, springAt, TODAY_MOTION } from '../../shared/motion'

export const canMove = (element: Element | null): element is HTMLElement => (
  element !== null && typeof element.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
)

// The cells, not the rows: the page keeps the current row and the open name in view by their boxes, which must not travel.
const HEAD = '.workout-item-head button:not(.workout-exercise-more)'
const ITEMS = `${HEAD}, .workout-exercise-more, .workout-group-member > *, .workout-set-header, .workout-set-mark:not([hidden]), .workout-set-row > *, .workout-round-rest, .session-history-retry, .workout-add-set, .workout-list-row, .workout-list-add`
const BODY = '.workout-item-body:not([inert])'
const easing = `cubic-bezier(${EASE.out.join(',')})`
const LEAVE = 120

// Offset from its place and speed per second, as Today's rows and the Android list move.
type Spring = readonly [x: number, v: number]
const STILL: Spring = [0, 0]
const { rows: OMEGA, settle: SETTLE } = TODAY_MOTION
const FRAMES = Array.from({ length: 29 }, (_, index) => index * SETTLE / 28)
const springNow = ([x, v]: Spring, ms: number) => ms < SETTLE ? springAt(x, v, OMEGA, ms / 1000) : { x: 0, v: 0 }
const isStill = ([x, v]: Spring, near: number) => Math.abs(x) <= near && Math.abs(v) <= near * 2
const px = (value: number) => `${Math.round(value * 100) / 100}px`
const run = (element: Element, frame: (at: (spring: Spring) => number) => Keyframe) => (
  hold(element.animate(FRAMES.map((ms) => frame((spring) => springNow(spring, ms).x)), { duration: SETTLE }))
)

interface Move { animation: Animation; y: Spring; scale: Spring }
const travelling = new Map<Element, Move>()
// Everything that stops under a finger, with the names growing and the sets being uncovered.
const held = new Set<Animation>()
let stopWatching: (() => void) | null = null
let changing = false

// A tap clicks what is under the finger after it lifts, not what it pressed, so nothing travels from the press to its click.
function watch(stack: Element) {
  stopWatching?.()
  const listening = new AbortController()
  const { signal } = listening
  let finger: number | undefined
  let lifted: number | undefined
  const letGo = () => {
    window.clearTimeout(lifted)
    finger = undefined
    for (const animation of held) if (animation.playState === 'paused') animation.play()
  }
  stack.addEventListener('pointerdown', (event) => {
    window.clearTimeout(lifted)
    finger = (event as PointerEvent).pointerId
    for (const animation of held) {
      if (animation.playState !== 'running') continue
      const at = animation.currentTime
      animation.pause()
      // Pausing alone waits for the next frame, and the row would still move in it.
      animation.currentTime = at
    }
  }, { capture: true, signal })
  // A finger that lifts somewhere else, or after a long press, brings no click.
  window.addEventListener('pointerup', ({ pointerId }) => { if (pointerId === finger) lifted = window.setTimeout(letGo, 300) }, { capture: true, signal })
  window.addEventListener('pointercancel', ({ pointerId }) => { if (pointerId === finger) letGo() }, { capture: true, signal })
  window.addEventListener('click', letGo, { capture: true, signal })
  // Not in the capture phase, where a field losing focus to the pressed button would let go before its click.
  window.addEventListener('blur', letGo, { signal })
  stopWatching = () => {
    letGo()
    listening.abort()
    stopWatching = null
  }
}

function hold(animation: Animation) {
  held.add(animation)
  const done = () => {
    held.delete(animation)
    if (held.size) return
    travelling.clear()
    stopWatching?.()
  }
  animation.finished.then(done, done)
  return animation
}

// For leaving the workout: nothing of it stays held, moving or listened to.
export function settleRoom(): void {
  stopWatching?.()
  held.forEach((animation) => animation.cancel())
  held.clear()
  travelling.clear()
}

interface Place {
  y: number
  inStack: number
  v: number
  // The name of an exercise is one element at two sizes: its font and line in the layout, its scale and speed on screen.
  font: number
  line: number
  scale: number
  growth: number
}

// Where each item is seen. A name counts by the middle of its first line, which its size does not move.
function places(stack: Element) {
  const top = stack.getBoundingClientRect().top
  return new Map(Array.from(stack.querySelectorAll<HTMLElement>(ITEMS), (item): [HTMLElement, Place] => {
    const move = travelling.get(item)
    const ms = Number(move?.animation.currentTime ?? 0)
    const { v } = springNow(move?.y ?? STILL, ms)
    const size = springNow(move?.scale ?? STILL, ms)
    const name = item.querySelector('.workout-item-title')
    const style = name && getComputedStyle(name)
    const font = Number.parseFloat(style?.fontSize ?? '') || 0
    const line = Number.parseFloat(style?.lineHeight ?? '') || font * 1.2
    const scale = 1 + size.x
    const y = (name ?? item).getBoundingClientRect().top + scale * line / 2
    return [item, { y, inStack: y - top, v, font, line, scale, growth: size.v }]
  }))
}

interface Room {
  stack: Element
  seen: Map<HTMLElement, Place>
  // Items that were on their way, and where everything stood in the layout before the change.
  moving: Set<Element>
  before: Map<HTMLElement, Place>
  open: { body: HTMLElement; block: Element | null; y: number; opacity: number } | null
}

// An exercise or a group is one child of the list.
const blockOf = (stack: Element, body: Element | null) => body && (Array.from(stack.children).find((child) => child.contains(body)) ?? null)
const headOf = (block: Element | null | undefined) => block?.querySelector(HEAD) ?? null
const itemBelow = (block: Element | null | undefined) => {
  const next = block?.nextElementSibling ?? null
  return headOf(next) ?? next
}

// What the list looks like just before a change of it reaches the DOM.
export function captureRoom(stack: Element | null): Room | null {
  if (changing || !canMove(stack)) return null
  for (const left of stack.querySelectorAll('.workout-item-body[inert]')) left.remove()
  const seen = places(stack)
  const body = stack.querySelector<HTMLElement>(BODY)
  const first = body?.querySelector(ITEMS)
  const offset = first && travelling.get(first)
  const open = body && {
    body,
    block: blockOf(stack, body),
    y: body.getBoundingClientRect().top + (offset ? springNow(offset.y, Number(offset.animation.currentTime ?? 0)).x : 0),
    opacity: Number(getComputedStyle(body).opacity || 1),
  }
  const moving = new Set<Element>([...seen.keys()].filter((item) => travelling.has(item) && held.has(travelling.get(item)!.animation)))
  for (const animation of held) animation.cancel()
  travelling.clear()
  return { stack, seen, moving, before: moving.size ? places(stack) : seen, open }
}

const fadeIn = (item: Element) => hold(item.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 60, duration: 140, easing, fill: 'backwards' }))

// Lets the changed list travel from where it was seen. With `whole` that is everything, also what only the page's scroll moved.
export function playRoom({ stack, seen, moving, before, open }: Room, whole: boolean, adds = true): void {
  const now = places(stack)
  const body = stack.querySelector<HTMLElement>(BODY)
  const block = blockOf(stack, body)
  const opened = body !== null && body !== open?.body
  const springs = new Map<Element, Move['y']>()
  for (const [item, to] of now) {
    const from = seen.get(item)
    if (!from) continue
    const displaced = whole || moving.has(item) || Math.abs(before.get(item)!.inStack - to.inStack) > 0.5
    const spring: Spring = [from.y - to.y, from.v]
    springs.set(item, displaced && !isStill(spring, 0.5) ? spring : STILL)
  }
  const springOf = (item: Element | null) => (item && springs.get(item)) ?? STILL
  const below = springOf(itemBelow(block))
  const closed = whole && open && !open.body.isConnected && open.block?.isConnected ? open : null
  // Its place is read before anything moves again.
  const closing = closed && leaveBody(closed, springOf(headOf(closed.block)), springOf(itemBelow(closed.block)))

  for (const [item, to] of now) {
    const from = seen.get(item)
    const inOpened = opened && block!.contains(item) && headOf(block) !== item
    if (!from && (inOpened ? !body.contains(item) : whole || adds)) fadeIn(item)
    const y = inOpened ? springOf(headOf(block)) : springOf(item)
    const scale: Spring = from && from.font && to.font
      ? [from.scale * from.font / to.font - 1, from.growth * from.font / to.font]
      : STILL
    const grows = !isStill(scale, 0.005)
    if (y === STILL && !grows) continue
    travelling.set(item, { animation: run(item, (at) => ({ translate: `0 ${px(at(y))}` })), y, scale })
    if (grows) {
      run(item.querySelector('.workout-item-title')!, (at) => ({ scale: String(1 + at(scale)), translate: `0 ${px(-at(scale) * to.line / 2)}` }))
    }
  }
  // The sets are seen down to the row under them, also when that row stands still and they come in from behind it.
  if (body && (below !== STILL || springOf(headOf(block)) !== STILL) && (whole || moving.has(itemBelow(block)!))) {
    run(body, (at) => ({ clipPath: `inset(-100vh -10px ${px(-at(below))})` }))
  }
  const shown = opened ? 0 : open?.opacity ?? 1
  if (body && shown < 1) hold(body.animate([{ opacity: shown }, { opacity: 1 }], { duration: 180, easing }))
  closing?.()
  if (closed) for (const item of closed.block!.querySelectorAll('.workout-list-row > :not(.workout-item-title)')) fadeIn(item)
  if (held.size) watch(stack)
}

// React is done with the sets of the exercise that closed; they fade where they stood, under its name, while the rows below close in.
function leaveBody({ body, block, y, opacity }: NonNullable<Room['open']>, head: Spring, below: Spring) {
  const top = y - head[0]
  const next = itemBelow(block)
  body.toggleAttribute('inert', true)
  body.setAttribute('aria-hidden', 'true')
  body.style.top = px(top - block!.getBoundingClientRect().top)
  block!.append(body)
  const height = body.getBoundingClientRect().height
  const room = next ? next.getBoundingClientRect().top - top : height
  return () => {
    run(body, (at) => ({ translate: `0 ${px(at(head))}`, clipPath: `inset(0 -10px ${px(height - room - at(below) + at(head))})` }))
    const fade = hold(body.animate([{ opacity }, { opacity: 0 }], { duration: LEAVE, fill: 'forwards' }))
    const gone = () => body.remove()
    fade.finished.then(gone, gone)
  }
}

// Runs a change of the sets, which has to reach the DOM and scroll the page before it returns, and lets what stands below
// travel from where it is seen. What the page holds in place by scrolling stays there.
export function makeRoom(stack: Element | null, change: () => void, adds: boolean): void {
  const room = captureRoom(stack)
  changing = true
  try {
    change()
  } finally {
    changing = false
  }
  if (room) playRoom(room, false, adds)
}
