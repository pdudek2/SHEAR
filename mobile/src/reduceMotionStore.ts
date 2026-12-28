export interface ReduceMotionStore {
  start(): void
  getSnapshot(): boolean | null
  read(): Promise<boolean>
  subscribe(listener: () => void): () => void
}

export function createReduceMotionStore(io: {
  read: () => Promise<boolean>
  subscribe: (onChange: (value: boolean) => void) => () => void
}): ReduceMotionStore {
  let value: boolean | null = null
  let started = false
  let seenEvent = false
  let inflight: Promise<boolean> | null = null
  const listeners = new Set<() => void>()

  const notify = () => { listeners.forEach((listener) => listener()) }
  const settle = (next: boolean) => {
    if (seenEvent) return value ?? next
    if (value !== next) {
      value = next
      notify()
    }
    return next
  }

  const start = () => {
    if (started) return
    started = true
    io.subscribe((next) => {
      seenEvent = true
      if (value === next) return
      value = next
      notify()
    })
    inflight = io.read().then(settle, () => settle(false))
  }

  return {
    start,
    getSnapshot: () => value,
    read: () => {
      start()
      return value !== null ? Promise.resolve(value) : inflight!
    },
    subscribe(listener) {
      start()
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}
