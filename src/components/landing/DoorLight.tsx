import { useEffect, useRef, useState } from 'react'
import { useMotionValue, useSpring, type MotionValue } from 'framer-motion'
import { FRAGMENT, ROOM, opening } from './room'
import { ramp } from './story'

function grain(): Uint8Array {
  let n = 8127
  return Uint8Array.from({ length: 65536 }, () => {
    n = (Math.imul(n, 1664525) + 1013904223) | 0
    return (n >>> 0) >>> 24
  })
}

interface View { open: number; glow: number; near: number; zoom: number }
interface Place { x: number; y: number; tall: number; eye: number }

// Where the scene stands, in pixels of the page. `zoom` steps closer with the foot of the door kept in place, so what stands
// under it stays under it. `near` walks up to the door: the size grows evenly to the eye and the position follows the size.
function place(far: HTMLElement, close: HTMLElement, { near, zoom }: View): Place {
  const from = far.offsetHeight * zoom
  const top = far.offsetTop + 0.511 * (far.offsetHeight - from)
  const tall = from * (close.offsetHeight / from) ** near
  const way = (tall - from) / Math.max(1, close.offsetHeight - from)
  return { x: far.offsetLeft + (close.offsetLeft - far.offsetLeft) * way, y: top + (close.offsetTop - top) * way, tall, eye: ROOM.eyeZ * far.offsetHeight / tall }
}

function start(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false })
  if (!gl) return null
  const program = gl.createProgram()!
  for (const [type, source] of [[gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}'], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const corner = gl.getAttribLocation(program, 'a')
  gl.enableVertexAttribArray(corner)
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, 256, 256, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, grain())
  for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR)
  const at = (name: string) => gl.getUniformLocation(program, name)
  const [size, door, scene, p, glow, flood, eye, rest] = [at('size'), at('door'), at('scene'), at('p'), at('glow'), at('flood'), at('eye'), at('rest')]
  let quality = 1
  canvas.style.transform = ''
  let pace = 16
  let last = 0
  return (view: View, at: Place, now: number, moving: boolean) => {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    const full = Math.min(devicePixelRatio, 2, Math.sqrt(3_200_000 / (width * height)))
    const [w0, h0] = [Math.round(width * full), Math.round(height * full)]
    if (canvas.width !== w0 || canvas.height !== h0) {
      canvas.width = w0
      canvas.height = h0
    }
    // A device that cannot keep up for many frames gets fewer pixels, not fewer frames. The room is drawn into a corner of
    // the canvas and stretched, because resizing a canvas stops the page for longer than it saves.
    if (moving) pace += (Math.min(40, now - last) - pace) * 0.05
    last = now
    if (pace > 22 && quality > 0.5) {
      quality *= 0.8
      pace = 16
      canvas.style.transform = `scale(${1 / quality})`
    }
    const ratio = full * quality
    const [w, h] = [w0 * quality, h0 * quality]
    gl.viewport(0, 0, w, h)
    gl.uniform2f(size, w, h)
    gl.uniform2f(door, at.x * ratio, at.y * ratio)
    gl.uniform1f(scene, at.tall * ratio)
    gl.uniform1f(p, 1 - view.open)
    gl.uniform1f(glow, view.glow)
    gl.uniform1f(flood, view.near ** 2)
    gl.uniform1f(eye, at.eye)
    const foot = at.y + 0.511 * at.tall
    if (width < 1024) {
      const walk = Math.max(0.02, 1 - view.near * 3.5)
      gl.uniform2f(rest, 66 * ratio, (foot + 90 / walk ** 4) * ratio)
    }
    else gl.uniform2f(rest, 0.01, 1e5)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
}

const fract = (value: number) => value - Math.floor(value)
const MOTES = Array.from({ length: 48 }, (_, i) => ({ across: fract(i * 0.61803), up: fract(i * 0.75488), deep: 0.04 + 0.7 * fract(i * 0.5698), size: 1 + 1.6 * fract(i * 0.3247) ** 2, phase: i * 2.4 }))

// One soft speck, drawn at every size.
function speck(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 32
  const pen = canvas.getContext('2d')!
  const soft = pen.createRadialGradient(16, 16, 0, 16, 16, 16)
  soft.addColorStop(0, 'rgb(255 236 214)')
  soft.addColorStop(0.3, 'rgb(255 230 204 / .55)')
  soft.addColorStop(1, 'rgb(255 226 198 / 0)')
  pen.fillStyle = soft
  pen.fillRect(0, 0, 32, 32)
  return canvas
}

// Dust in the shaft of light; a mote shows only where the light passes, so a narrower door lights fewer of them.
function dust(canvas: HTMLCanvasElement, mark: HTMLCanvasElement, view: View, at: Place, now: number, lean: [number, number]) {
  const pen = canvas.getContext('2d')!
  const ratio = Math.min(devicePixelRatio, 2)
  const [w, h] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)]
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  pen.clearRect(0, 0, w, h)
  const [left, right] = opening(1 - view.open)
  const strength = view.glow * Math.min(1, Math.sqrt((right - left) / 0.132)) * (1 - ramp(0.35, 0.75, view.near))
  if (strength < 0.02) return
  const time = now / 1000
  const eyeX = ROOM.eyeX * at.eye / ROOM.eyeZ
  for (const mote of MOTES) {
    const across = fract(mote.across + time * 0.006 + 0.03 * Math.sin(time * 0.31 + mote.phase))
    const up = fract(mote.up - time * 0.004)
    const height = ROOM.head * up - ROOM.sunY * (mote.deep + ROOM.thick)
    const away = at.eye - mote.deep
    if (height < 0 || away < 0.2) continue
    const near = at.eye / away
    const x = eyeX + (left + (right - left) * across - ROOM.sunX * mote.deep - eyeX) * near
    const y = 0.511 - ROOM.eyeY - (height - ROOM.eyeY) * near
    const size = mote.size * near
    const alpha = strength * 0.6 * Math.sin(Math.PI * across) * ramp(0, 0.05, height) * ramp(1, 0.85, up) * (0.7 + 0.3 * Math.sin(time * 0.5 + mote.phase)) / Math.max(1, size * 0.6)
    if (alpha < 0.02) continue
    pen.globalAlpha = alpha
    pen.drawImage(mark, (at.x + x * at.tall - size - lean[0] * near * 8) * ratio, (at.y + y * at.tall - size - lean[1] * near * 5) * ratio, size * 2 * ratio, size * 2 * ratio)
  }
}

const LEAN = { visualDuration: 0.9, bounce: 0 }

type Values = { [Key in keyof View]: MotionValue<number> }

// The room behind the whole page. `open` is the door (1 for the whole day, below 0 for no time left), `glow` how much the
// room steps forward, `zoom` and `near` the camera. The room is drawn only when one of them or the size changes; `alive`
// keeps the dust moving in between. CSS places the two marks: the left edge is the middle of the door, the height the scene's.
export default function DoorLight({ open, glow, near, zoom, alive }: Values & { alive: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const air = useRef<HTMLCanvasElement>(null)
  const far = useRef<HTMLElement>(null)
  const close = useRef<HTMLElement>(null)
  const [failed, setFailed] = useState(false)
  const [leanX, leanY] = [useMotionValue(0), useMotionValue(0)]
  const [softX, softY] = [useSpring(leanX, LEAN), useSpring(leanY, LEAN)]
  // The room leans away from the mouse and the dust, which hangs nearer, leans further.
  useEffect(() => {
    if (!alive) return
    const follow = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      leanX.set(event.clientX / window.innerWidth * 2 - 1)
      leanY.set(event.clientY / window.innerHeight * 2 - 1)
    }
    window.addEventListener('pointermove', follow, { passive: true })
    return () => window.removeEventListener('pointermove', follow)
  }, [alive, leanX, leanY])
  useEffect(() => {
    const canvas = ref.current!
    let draw = start(canvas)
    if (!draw) {
      setFailed(true)
      return
    }
    let frame = 0
    let stale = true
    let moving = false
    const mark = speck()
    const paint = (now: number) => {
      // React takes the marks away before it stops this loop.
      if (!far.current || !close.current) return
      const view = { open: open.get(), glow: glow.get(), near: near.get(), zoom: zoom.get() }
      const lean: [number, number] = [softX.get(), softY.get()]
      const at = place(far.current, close.current, view)
      at.x -= lean[0] * 9
      at.y -= lean[1] * 4
      if (stale) draw?.(view, at, now, moving)
      moving = stale
      stale = false
      if (alive) dust(air.current!, mark, view, at, now, lean)
      frame = alive ? requestAnimationFrame(paint) : 0
    }
    const request = () => {
      stale = true
      frame ||= requestAnimationFrame(paint)
    }
    const observer = new ResizeObserver(request)
    observer.observe(canvas)
    // A phone may take the graphics away from a page in the background and give them back empty.
    const lose = (event: Event) => { event.preventDefault(); draw = null; setFailed(true) }
    const restore = () => {
      draw = start(canvas)
      setFailed(!draw)
    }
    canvas.addEventListener('webglcontextlost', lose)
    canvas.addEventListener('webglcontextrestored', restore)
    const stops = [open, glow, near, zoom, softX, softY].map((value) => value.on('change', request))
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.removeEventListener('webglcontextlost', lose)
      canvas.removeEventListener('webglcontextrestored', restore)
      stops.forEach((stop) => stop())
    }
  }, [open, glow, near, zoom, softX, softY, alive])
  return (
    <div className="door-light" data-failed={failed || undefined} aria-hidden="true">
      <canvas ref={ref} /><canvas ref={air} className="door-light-air" /><i ref={far} /><i ref={close} data-near />
    </div>
  )
}
