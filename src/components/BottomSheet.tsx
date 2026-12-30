import { useId, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { animate, motion, useIsPresent, useMotionValue, useTransform } from 'framer-motion'
import { X } from 'lucide-react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useSheetPose } from '../hooks/useSheetPose'
import { EASE, FADE, flingSpeed, omegaOf, returnSpeed, SHEET_DRAG_ELASTIC, SPRING, shouldDismissSheet } from '../shared/motion'
import { repeatsOpeningTap } from '../shared/workoutPress'

interface BottomSheetProps {
  title: string
  onClose: () => void
  description?: ReactNode
  tall?: boolean
  suspended?: boolean
  initialFocusRef?: RefObject<HTMLElement | null>
  children: ReactNode
}

export default function BottomSheet({ title, description, onClose, tall = false, suspended = false, initialFocusRef, children }: BottomSheetProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const [shownAt] = useState(() => performance.now())
  const { centred, reduced, hidden, transition } = useSheetPose(1024)
  const present = useIsPresent()
  const y = useMotionValue<number | string>(centred || reduced ? 0 : '100%')
  const height = () => panelRef.current?.getBoundingClientRect().height || 1
  const inPixels = (at: number | string) => typeof at === 'number' ? at : parseFloat(at) / 100 * height()
  // On a phone the page dims with the sheet's place, so it follows the finger too.
  const dim = useTransform(y, (at) => Math.max(0, Math.min(1, 1 - (typeof at === 'number' ? at / height() : parseFloat(at) / 100))))
  const drag = useRef<{ pointer: number; from: number; track: { t: number; y: number }[] } | null>(null)

  // Framer turns a move between 0 and a percentage into text and misreads its speed, so the sheet runs in pixels.
  useLayoutEffect(() => { y.jump(inPixels(y.get()), false) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const tapOutside = (event: MouseEvent) => { if (!repeatsOpeningTap(shownAt, event.timeStamp)) onClose() }

  function grab(event: PointerEvent<HTMLElement>) {
    if (centred || event.button !== 0 || !event.isPrimary) return
    const from = inPixels(y.get())
    y.jump(from)
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointer: event.pointerId, from, track: [{ t: event.timeStamp, y: event.clientY }] }
  }
  function pull(event: PointerEvent<HTMLElement>) {
    const held = drag.current
    if (!held || !present || event.pointerId !== held.pointer) return
    held.track.push({ t: event.timeStamp, y: event.clientY })
    y.set(Math.max(0, held.from + (event.clientY - held.track[0]!.y) * SHEET_DRAG_ELASTIC))
  }
  function release(event: PointerEvent<HTMLElement>, cancelled = false) {
    const held = drag.current
    if (!held || event.pointerId !== held.pointer) return
    drag.current = null
    if (!present) return
    held.track.push({ t: event.timeStamp, y: event.clientY })
    const speed = cancelled ? 0 : flingSpeed(held.track)
    // The owner may refuse to close; if it agrees, the exit takes over from here at this speed.
    animate(y, 0, { ...transition, velocity: returnSpeed(inPixels(y.get()), speed * SHEET_DRAG_ELASTIC, omegaOf(SPRING.sheet)) })
    if (!cancelled && shouldDismissSheet(event.clientY - held.track[0]!.y, speed)) onClose()
  }

  useDialogA11y({ containerRef: panelRef, onClose, initialFocusRef, active: present, suspended })

  return createPortal(
    <div className="bottom-sheet-layer" inert={!present || suspended || undefined} aria-hidden={!present || undefined}>
      {centred || reduced ? <motion.div
        key="fade"
        className="bottom-sheet-scrim"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: FADE.in, ease: EASE.out }}
        onClick={tapOutside}
      /> : <motion.div key="follow" className="bottom-sheet-scrim" style={{ opacity: dim }} onClick={tapOutside} />}
      <motion.div
        ref={panelRef}
        className="bottom-sheet"
        data-tall={tall || undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        initial={hidden}
        animate={{ opacity: 1, y: 0 }}
        variants={{ away: () => centred ? hidden : { y: height() } }}
        exit="away"
        transition={transition}
        style={{ y }}
      >
        <div className="bottom-sheet-grab" onPointerDown={grab} onPointerMove={pull} onPointerUp={(event) => release(event)} onPointerCancel={(event) => release(event, true)}>
          <h2 id={titleId}>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        <button type="button" className="bottom-sheet-close" aria-label="Close" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
        {children}
      </motion.div>
    </div>,
    document.body,
  )
}
