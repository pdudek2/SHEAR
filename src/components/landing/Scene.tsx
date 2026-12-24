import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react'

interface Props {
  part: RefObject<HTMLElement | null>
  // Its scroll, start to end, is the time the stage stays in place.
  track: RefObject<HTMLElement | null>
  className: string
  // How long the stage stays in place on a narrow and on a wide screen, in heights of the screen.
  hold: readonly [number, number]
  labelledBy?: string
  children: ReactNode
}

// A part of the page that stays in place while the scroll plays it. A stage taller than the screen first scrolls to its end,
// or to the element marked `data-hold-to`.
export default function Scene({ part, track, className, hold, labelledBy, children }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = stage.current!
    const observer = new ResizeObserver(() => {
      const end = element.querySelector('[data-hold-to]')
      const kept = end ? (end.getBoundingClientRect().bottom - element.getBoundingClientRect().top) * (element.offsetHeight / element.getBoundingClientRect().height) + 14 : element.offsetHeight
      element.parentElement!.style.setProperty('--stage', `${element.offsetHeight}px`)
      element.parentElement!.style.setProperty('--kept', `${kept}px`)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return (
    <section ref={part} className="landing-scene" style={{ '--hold-narrow': hold[0], '--hold-wide': hold[1] } as CSSProperties} aria-labelledby={labelledBy}>
      <i ref={track} className="landing-track" aria-hidden="true" />
      <div ref={stage} className={`landing-stage ${className}`}>{children}</div>
    </section>
  )
}
