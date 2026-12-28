import { EASE } from '../../shared/motion'

export const canMove = (element: Element | null): element is HTMLElement => (
  element !== null && typeof element.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
)

// The cells, not the rows: the page keeps the current row in view by its box, which must not travel.
const ITEMS = '.workout-set-row > *, .workout-round-rest, .workout-add-set, .workout-list-row, .workout-list-add'
const easing = `cubic-bezier(${EASE.out.join(',')})`
const travelling = new Map<Element, Animation>()
let stopWatching: (() => void) | null = null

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
    for (const animation of travelling.values()) if (animation.playState === 'paused') animation.play()
  }
  stack.addEventListener('pointerdown', (event) => {
    window.clearTimeout(lifted)
    finger = (event as PointerEvent).pointerId
    for (const animation of travelling.values()) {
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

function travel(item: Element, animation: Animation) {
  travelling.set(item, animation)
  const done = () => {
    if (travelling.get(item) === animation) travelling.delete(item)
    if (!travelling.size) stopWatching?.()
  }
  animation.finished.then(done, done)
}

// For leaving the workout: nothing of it stays held, moving or listened to.
export function settleRoom(): void {
  stopWatching?.()
  travelling.forEach((animation) => animation.cancel())
  travelling.clear()
}

function places(stack: Element) {
  const top = stack.getBoundingClientRect().top
  return new Map(Array.from(stack.querySelectorAll<HTMLElement>(ITEMS), (item) => {
    const y = item.getBoundingClientRect().top
    return [item, { y, inStack: y - top }]
  }))
}

// Runs a change of the sets, which has to reach the DOM and scroll the page before it returns, and lets what stands below
// travel from where it is seen. What the page holds in place by scrolling stays there.
export function makeRoom(stack: Element | null, change: () => void, adds: boolean): void {
  if (!canMove(stack)) {
    change()
    return
  }
  const seen = places(stack)
  const moving = new Set([...seen.keys()].filter((item) => ['running', 'paused'].includes(travelling.get(item)?.playState ?? '')))
  moving.forEach((item) => travelling.get(item)!.cancel())
  const before = moving.size ? places(stack) : seen
  change()
  for (const [item, now] of places(stack)) {
    const from = seen.get(item)
    if (!from) {
      if (adds) item.animate([{ opacity: 0 }, { opacity: 1 }], { delay: 60, duration: 140, easing, fill: 'backwards' })
      continue
    }
    const displaced = moving.has(item) || Math.abs(before.get(item)!.inStack - now.inStack) > 0.5
    const distance = from.y - now.y
    if (displaced && Math.abs(distance) > 0.5) {
      travel(item, item.animate([{ translate: `0 ${distance}px` }, { translate: '0 0' }], { duration: 260, easing }))
    }
  }
  if (travelling.size) watch(stack)
}
