import type { MouseEvent, PointerEvent } from 'react'
export { planPositions, setReference } from '../../shared/workoutDisplay'

export const MEMBER_LETTERS = 'ABCDEF'

// A tap on a field that already has focus fires no focus event (Android Chrome keeps focus after Back hides the
// keyboard), so the caret would land inside the number; selecting it again makes typing replace it.
let retapped: EventTarget | null = null
export const selectOnRetap = {
  onPointerDown: (event: PointerEvent<HTMLInputElement>) => { retapped = document.activeElement === event.currentTarget ? event.currentTarget : null },
  // Releasing the mouse on selected text puts the caret there (WebKit already on the first tap) unless prevented.
  onMouseUp: (event: MouseEvent<HTMLInputElement>) => { event.preventDefault() },
  onClick: (event: MouseEvent<HTMLInputElement>) => { if (retapped === event.currentTarget) event.currentTarget.select(); retapped = null },
}
