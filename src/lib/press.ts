const CONTROL = 'button, a[href], [role="button"]'
// Further than this a touch is a scroll or a drag.
const SLOP = 10

// Marks the control under a pointer with `data-pressed` for press.css. Touch browsers hold :active back for some 150 ms,
// until they know the finger is not scrolling. It only watches: what a control does stays with its click.
export function trackPress(): () => void {
  let held: { pointer: number; control: Element; x: number; y: number } | null = null
  const end = () => {
    held?.control.removeAttribute('data-pressed')
    held = null
  }
  const down = (event: PointerEvent) => {
    if (!event.isPrimary) return
    end()
    const control = event.target instanceof Element ? event.target.closest(CONTROL) : null
    if (!control || event.button !== 0 || control.matches(':disabled, [aria-disabled="true"]')) return
    held = { pointer: event.pointerId, control, x: event.clientX, y: event.clientY }
    control.setAttribute('data-pressed', '')
  }
  const move = (event: PointerEvent) => {
    if (held?.pointer !== event.pointerId) return
    if (event.pointerType === 'mouse' ? !held.control.contains(event.target as Node) : Math.hypot(event.clientX - held.x, event.clientY - held.y) > SLOP) end()
  }
  const up = (event: PointerEvent) => { if (held?.pointer === event.pointerId) end() }
  // A touch starts out captured by what it landed on; captured by anything around the control, it has become a drag.
  const captured = (event: Event) => { if (held && !held.control.contains(event.target as Node)) end() }

  const stop = new AbortController()
  const options = { capture: true, passive: true, signal: stop.signal }
  document.addEventListener('pointerdown', down, options)
  document.addEventListener('pointermove', move, options)
  document.addEventListener('pointerup', up, options)
  document.addEventListener('pointercancel', up, options)
  document.addEventListener('gotpointercapture', captured, options)
  window.addEventListener('blur', end, { signal: stop.signal })
  return () => { end(); stop.abort() }
}
