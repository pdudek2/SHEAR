import { useCallback, useEffect, useRef, type FocusEvent } from 'react'
import { Link } from 'react-router-dom'
import { animate, motion, useMotionValue, useMotionValueEvent, useReducedMotion, useScroll, useSpring, useTransform } from 'framer-motion'
import BrandMark from '../components/BrandMark'
import DoorLight from '../components/landing/DoorLight'
import Scene from '../components/landing/Scene'
import { FOLLOW, MINUTES_LEFT, doorAt, ramp } from '../components/landing/story'
import LandingCompression from '../components/LandingCompression'
import LandingDemo from '../components/LandingDemo'
import LandingPaste from '../components/LandingPaste'
import { saveLandingPlan } from '../lib/landingPlanStorage'
import { EXAMPLE_DAY } from '../shared/landingDay'
import '../landing.css'

interface Span { top: number; bottom: number }
type Part = 'cut' | 'plan' | 'log' | 'close'
const CLOSED = -0.27

// One room behind the whole page: the part in the middle of the screen says how far the door stands open.
export default function LandingPage() {
  const reduceMotion = useReducedMotion()
  const cut = useRef<HTMLElement>(null)
  const plan = useRef<HTMLElement>(null)
  const log = useRef<HTMLElement>(null)
  const close = useRef<HTMLElement>(null)
  const cutTrack = useRef<HTMLElement>(null)
  const planTrack = useRef<HTMLElement>(null)
  const logTrack = useRef<HTMLElement>(null)
  const planSeen = useMotionValue(0)
  const pasted = useRef<string | null>(null)
  const keepPlan = useCallback((text: string | null) => { pasted.current = text }, [])
  const carryPlan = () => { if (pasted.current) saveLandingPlan(pasted.current) }

  const door = useMotionValue(1)
  const glow = useMotionValue(1)
  const zoom = useMotionValue(1)
  const arrived = useMotionValue(0)
  const softDoor = useSpring(door, FOLLOW)
  const softGlow = useSpring(glow, FOLLOW)
  const softZoom = useSpring(zoom, FOLLOW)
  const open = useTransform(() => CLOSED + (softDoor.get() - CLOSED) * arrived.get())
  const { scrollY } = useScroll()
  const follow = useSpring(scrollY, { visualDuration: 0.22, bounce: 0 })
  const { scrollYProgress: cutting } = useScroll({ target: cutTrack, offset: ['start start', 'end end'] })
  const { scrollYProgress: logging } = useScroll({ target: logTrack, offset: ['start start', 'end end'] })
  const { scrollYProgress: walking } = useScroll({ target: close, offset: ['start start', 'end end'] })
  const walk = useSpring(walking, FOLLOW)
  const near = useTransform(walk, [0.04, 0.82], [0, reduceMotion ? 0 : 1])
  const ending = useTransform(walk, [0.72, 0.86], [0, 1])
  const endingTouch = useTransform(ending, (shown) => (shown > 0.5 ? 'auto' : 'none'))

  const minutes = useRef<Record<Part, number>>({ cut: 70, plan: 30, log: MINUTES_LEFT[0]!, close: 78 })
  const part = useRef<Part>('cut')
  const setMinutes = useCallback((of: Part, min: number) => {
    minutes.current[of] = min
    if (part.current === of) door.set(doorAt(min))
  }, [door])
  const cutMinutes = useCallback((min: number) => setMinutes('cut', min), [setMinutes])
  const planMinutes = useCallback((min: number) => setMinutes('plan', min), [setMinutes])
  const logMinutes = useCallback((min: number) => setMinutes('log', min), [setMinutes])

  const look = useCallback(() => {
    if (!close.current) return
    const height = window.innerHeight
    const wide = window.innerWidth >= 1024
    // The hand-over follows the scroll softly, so a wheel's steps do not show in it.
    const behind = window.scrollY - follow.get()
    const [cutBox, planBox, logBox, closeBox] = [cut, plan, log, close].map((ref) => {
      const { top, bottom } = ref.current!.getBoundingClientRect()
      return { top: top + behind, bottom: bottom + behind }
    }) as [Span, Span, Span, Span]
    const [cutStage, planStage, logStage] = [cut, plan, log].map((ref) => ref.current!.lastElementChild as HTMLElement) as [HTMLElement, HTMLElement, HTMLElement]
    // A part is in place from the moment the one before it lets go; each hands the room over a little before that.
    const now: Part = closeBox.top < height * 0.1 ? 'close' : logBox.top < height * 0.1 ? 'log' : planBox.top < height * 0.1 ? 'plan' : 'cut'
    if (part.current !== now) {
      part.current = now
      door.set(doorAt(minutes.current[now]))
    }
    if (reduceMotion) return
    const passed = (box: Span) => ramp(0.4, -0.35, box.top / height)
    zoom.set(1 + (wide ? 0.4 : 0) * cutting.get() - (wide ? 0.2 : -0.25) * passed(planBox) + (wide ? 0.25 : 0.1) * passed(logBox) + 0.55 * logging.get())

    // On a narrow screen the first stage is longer than the screen, so its last lines are read before it goes.
    const late = wide ? 0 : 0.2
    const leave = (box: Span, by = 0) => ramp(-by, 0.32 - by, (box.bottom - height) / height)
    const enter = (box: Span, by = 0) => ramp(by, 0.3 + by, -box.top / height)
    const result = planStage.querySelector<HTMLElement>('.landing-paste-result')
    // A day longer than a narrow screen follows the form in the flow of the page, to be read from its first line.
    const long = !wide && !!result && result.offsetHeight + 24 > height
    planStage.toggleAttribute('data-long', long)
    const swapping = !wide && !!result && !long
    const lift = Math.max(0, planStage.offsetHeight - height)
    const swap = !swapping ? 0 : (-planBox.top - lift) / height
    // On a short screen the stage has moved up by then; the result still stands on the floor, as far as there is room.
    const room = swapping ? Math.max(0, Math.min(lift, planStage.offsetHeight - result.offsetTop - result.offsetHeight)) : 0
    if (result) result.style.translate = !swapping ? '' : `0 ${room}px`
    const shades: [HTMLElement | null, number, number][] = [
      [cutStage, 1, leave(cutBox, late)],
      [planStage, enter(planBox, late), leave(planBox)],
      [logStage, enter(logBox), leave(logBox)],
      // The title stays over the result, unless a short screen has already moved it past the edge.
      ...[...planStage.querySelectorAll<HTMLElement>('.landing-title, .landing-about, .landing-paste-form')].map((element): [HTMLElement, number, number] => [element, 1, swapping && (lift > 24 || !element.matches('.landing-title')) ? ramp(0.92, 0.65, swap) : 1]),
      [result, swapping ? ramp(0.87, 1.15, swap) : 1, 1],
    ]
    const shown = !result ? 0 : long ? ramp(0.9, 0.3, result.getBoundingClientRect().top / height) : ramp(24, 84, lift - room) * shades.at(-1)![1]
    const lifted = wide ? 0 : Math.max(shown * shades[1]![2], ...[cutStage, logStage].map((stage, i) => ramp(24, 84, -stage.getBoundingClientRect().top) * shades[i * 2]![2]))
    glow.set(1 - (long ? 0.97 : 0.84) * lifted)
    planSeen.set(shades[1]![1] * shades.at(-1)![1])

    // What leaves comes a step closer and what enters comes from a step behind, as the camera walks.
    for (const [i, [element, come, go]] of shades.entries()) {
      if (!element) continue
      element.style.opacity = (come * go).toFixed(3)
      element.style.scale = (1 - 0.035 * (1 - come) + 0.05 * (1 - go)).toFixed(4)
      element.style.pointerEvents = come * go * (i > 2 ? shades[1]![1] * shades[1]![2] : 1) < 0.5 ? 'none' : 'auto'
    }
  }, [door, glow, zoom, cutting, logging, planSeen, follow, reduceMotion])
  useMotionValueEvent(follow, 'change', look)
  useEffect(() => {
    look()
    window.addEventListener('resize', look)
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(look)
    })
    observer.observe(plan.current!.lastElementChild!)
    return () => {
      window.removeEventListener('resize', look)
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [look])
  const settle = useCallback((of: HTMLElement, screens: number, behavior: ScrollBehavior) => {
    window.scrollTo({ top: window.scrollY + of.getBoundingClientRect().top + Math.max(0, (of.lastElementChild as HTMLElement).offsetHeight - window.innerHeight) + screens * window.innerHeight, behavior })
  }, [])
  // The keyboard can reach a part that has not come out of the dark yet.
  const reach = (event: FocusEvent<HTMLElement>) => {
    const scene = event.target.closest<HTMLElement>('.landing-scene')
    const faded = event.target.closest<HTMLElement>('.landing-paste-result, .landing-paste-form')
    if (reduceMotion || !scene || (Number((scene.lastElementChild as HTMLElement).style.opacity || 1) > 0.5 && Number(faded?.style.opacity || 1) > 0.5)) return
    settle(scene, scene === cut.current ? 0 : faded?.matches('.landing-paste-result') && window.innerWidth < 1024 ? 1.22 : 0.6, 'instant')
  }
  const showPlan = () => {
    look()
    const result = plan.current!.querySelector<HTMLElement>('.landing-paste-result')!
    if (reduceMotion) result.scrollIntoView({ block: 'nearest' })
    else if (result.matches('[data-long] *')) window.scrollTo({ top: window.scrollY + plan.current!.getBoundingClientRect().top + result.offsetTop - 24, behavior: 'smooth' })
    else if (window.innerWidth < 1024) settle(plan.current!, 1.22, 'smooth')
  }
  // The door opens as the page does.
  useEffect(() => {
    const opening = animate(arrived, 1, reduceMotion ? { duration: 0 } : { duration: 1.9, delay: 0.2, ease: [0.3, 0, 0.12, 1] })
    return () => opening.stop()
  }, [arrived, reduceMotion])

  return (
    <div className="landing">
      <DoorLight open={open} glow={softGlow} near={near} zoom={softZoom} alive={!reduceMotion} />
      <main onFocus={reach}>
        <Scene part={cut} track={cutTrack} className="landing-hero" hold={[1.25, 2.2]}>
          <header className="landing-bar">
            <Link to="/" className="landing-brand"><BrandMark />SHEAR</Link>
            <Link to="/login" className="landing-signin">Sign in</Link>
          </header>
          <div className="landing-copy">
            <h1>Your plan, cut to the time you have.</h1>
            <div className="landing-start">
              <p>SHEAR takes off sets, sometimes a whole exercise, and leaves the weights alone. Your saved plan stays as it is.</p>
              <Link to="/register" className="landing-action" data-hold-to onClick={carryPlan}>Create account</Link>
            </div>
          </div>
          <LandingCompression day={EXAMPLE_DAY} playing="loop" scroll={reduceMotion ? undefined : cutting} onMinutes={cutMinutes} />
        </Scene>

        <Scene part={plan} track={planTrack} className="landing-plan" hold={[1.65, 2.6]} labelledBy="landing-plan-title">
          <div className="landing-title"><h2 id="landing-plan-title">Try it on your own plan</h2></div>
          <p className="landing-about">Paste it from Notes or a spreadsheet, in English or Polish. Nothing is saved until you create an account.</p>
          <LandingPaste seen={planSeen} onMinutes={planMinutes} onShow={showPlan} onPlan={keepPlan} />
        </Scene>

        <Scene part={log} track={logTrack} className="landing-logging" hold={[1.9, 2.7]} labelledBy="landing-log-title">
          <div className="landing-title"><h2 id="landing-log-title">Then log it set by set</h2></div>
          <LandingDemo scroll={reduceMotion ? undefined : logging} onMinutes={logMinutes} />
        </Scene>
      </main>

      <footer ref={close} className="landing-close">
        <motion.div
          className="landing-end"
          style={reduceMotion ? undefined : { '--end': ending, pointerEvents: endingTouch } as never}
          onFocus={() => close.current!.scrollIntoView({ block: 'end' })}
        >
          <h2>Bring the plan you already train.</h2>
          <Link to="/register" className="landing-action" onClick={carryPlan}>Create account</Link>
          <small>Free on the web. The Android app is in testing.</small>
          <Link to="/privacy" className="landing-privacy">Privacy policy</Link>
        </motion.div>
      </footer>
    </div>
  )
}
