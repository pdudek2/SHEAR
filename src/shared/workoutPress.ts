const DOUBLE_TAP_MS = 300

type AndroidTouch = { nativeEvent: { pageX: number; pageY: number; timestamp: number } }
type Click = { detail: number; clientX: number; clientY: number; timeStamp: number }
let origin: { x: number; y: number; time: number; dialog?: string } | null = null

// The second tap of a double tap on the button that opened a sheet falls on the scrim now under the finger.
export const repeatsOpeningTap = (shownAt: number, time: number) => time - shownAt < DOUBLE_TAP_MS

export function clearWorkoutTouch() {
  origin = null
}

// A change of screen, row or panel height can put a different control under the finger.
export function workoutMove(run: () => void, target?: string) {
  return (event: Click | AndroidTouch) => {
    if ('detail' in event && !event.detail) return run()
    const point = 'clientX' in event
      ? { x: event.clientX, y: event.clientY, time: event.timeStamp }
      : { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY, time: event.nativeEvent.timestamp }
    const open = () => {
      origin = point.x || point.y ? point : null
      run()
    }
    if (target) pressWorkoutAction(open, target, point.time)
    else open()
  }
}

function repeatedTouch(x: number, y: number, time: number, dialog?: string) {
  if (!origin || (dialog && origin.dialog === dialog)) return false
  const elapsed = time - origin.time
  if (elapsed >= 0 && elapsed < DOUBLE_TAP_MS && Math.hypot(x - origin.x, y - origin.y) < 20) return true
  origin = null
  return false
}

export function captureWorkoutTouch({ nativeEvent: { pageX, pageY, timestamp } }: AndroidTouch) {
  return repeatedTouch(pageX, pageY, timestamp)
}

export function captureWorkoutClick(event: Click & { type: string; preventDefault(): void; stopPropagation(): void }, dialog?: string) {
  if (!event.detail) return
  const { clientX: x, clientY: y, timeStamp: time } = event
  if (repeatedTouch(x, y, time, dialog)) {
    event.preventDefault()
    event.stopPropagation()
  } else if (dialog && event.type === 'click' && (x || y)) {
    // Repeated taps still work in the sheet, but cannot reach a control it uncovers.
    origin = { x, y, time, dialog }
  }
}

// The dock stays under the thumb even when the button or route changes. Each row has its own check.
let acceptedAt = -Infinity
let lastTarget: string

// An answer can appear over Log set, then uncover the next Log set as it closes.
export function workoutQuestion() {
  const until = performance.now() + DOUBLE_TAP_MS
  return {
    captureTouch: () => performance.now() < until,
    onAnswer: (time = performance.now()) => {
      acceptedAt = time
      lastTarget = 'dock'
    },
  }
}

// Changing a value between two taps is a deliberate correction, even on the same row.
export function checkTarget(id: string, set: { weight: string; reps: string }) {
  return `row:${id}:${set.weight}:${set.reps}`
}

function pressWorkoutAction(run: () => void, target = 'dock', now = performance.now()) {
  if (target === lastTarget && now >= acceptedAt && now - acceptedAt < DOUBLE_TAP_MS) return
  acceptedAt = now
  lastTarget = target
  run()
}

// A busy JS thread can receive two neighbouring Android events hundreds of milliseconds apart.
export function workoutTap(run: () => void, target?: string) {
  return ({ nativeEvent }: { nativeEvent: { timestamp: number } }) => pressWorkoutAction(run, target, nativeEvent.timestamp)
}

export function workoutClick(run: () => void, target?: string) {
  return (event: Click) => event.detail ? pressWorkoutAction(run, target, event.timeStamp) : run()
}
