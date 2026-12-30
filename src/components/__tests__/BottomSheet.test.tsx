import { act, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AnimatePresence, MotionGlobalConfig } from 'framer-motion'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import BottomSheet from '../BottomSheet'
import ConfirmDialog from '../ConfirmDialog'

function drag(points: [number, number][]) {
  const grab = document.querySelector('.bottom-sheet-grab')!
  Object.defineProperty(grab, 'setPointerCapture', { value: () => undefined, configurable: true })
  points.forEach(([timeStamp, clientY], index) => {
    const kind = index === 0 ? 'pointerDown' : index === points.length - 1 ? 'pointerUp' : 'pointerMove'
    const event = createEvent[kind](grab, { button: 0, isPrimary: true, pointerId: 1, clientX: 100, clientY })
    Object.defineProperty(event, 'timeStamp', { value: 1000 + timeStamp })
    fireEvent(grab, event)
  })
}

describe('BottomSheet', () => {
  beforeEach(() => { MotionGlobalConfig.skipAnimations = true })
  afterEach(() => { MotionGlobalConfig.skipAnimations = false })

  async function open(onClose: () => void) {
    render(<BottomSheet title="Options" onClose={onClose}><button>Row</button></BottomSheet>)
    const sheet = screen.getByRole('dialog', { name: 'Options' })
    await waitFor(() => expect(sheet.style.transform).toBe('none'))
    return sheet
  }

  it.each([
    ['a quick flick', [[0, 0], [16, 12], [32, 30], [40, 40]], true],
    ['a long slow pull', [[0, 0], [300, 60], [600, 120], [900, 121]], true],
    ['a short pull', [[0, 0], [300, 30], [600, 40], [900, 40]], false],
    ['a long pull thrown back up', [[0, 0], [300, 160], [320, 140], [336, 110]], false],
    ['a quick pull held still before the release', [[0, 0], [16, 40], [32, 80], [500, 80]], false],
  ] as [string, [number, number][], boolean][])('on %s decides by where the finger was going', async (_, points, closes) => {
    const onClose = vi.fn()
    const sheet = await open(onClose)
    drag(points)
    expect(onClose).toHaveBeenCalledTimes(closes ? 1 : 0)
    // Its owner may refuse to close, so it always heads back to its place.
    await waitFor(() => expect(sheet.style.transform).toBe('none'))
  })

  it('the second tap of a double tap on its button lands on the scrim and does not close it', async () => {
    const onClose = vi.fn()
    const shownAt = vi.spyOn(performance, 'now').mockReturnValue(5000)
    await open(onClose)
    shownAt.mockRestore()
    const tapAt = (timeStamp: number) => {
      const scrim = document.querySelector('.bottom-sheet-scrim')!
      const event = createEvent.click(scrim)
      Object.defineProperty(event, 'timeStamp', { value: timeStamp })
      fireEvent(scrim, event)
    }
    tapAt(5150)
    expect(onClose).not.toHaveBeenCalled()
    tapAt(5300)
    expect(onClose).toHaveBeenCalledOnce()
  })

  // Framer runs the sheet in percent and leaves it at '0%', so this one needs its real animation.
  describe('with its real animation', () => {
    beforeEach(() => {
      MotionGlobalConfig.skipAnimations = false
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 390, 400))
    })
    afterEach(() => { vi.restoreAllMocks() })
    const frame = () => act(() => new Promise<void>((done) => { requestAnimationFrame(() => done()) }))
    const send = (kind: 'pointerDown' | 'pointerMove' | 'pointerUp', timeStamp: number, clientY: number) => {
      const grab = document.querySelector('.bottom-sheet-grab')!
      Object.defineProperty(grab, 'setPointerCapture', { value: () => undefined, configurable: true })
      const event = createEvent[kind](grab, { button: 0, isPrimary: true, pointerId: 1, clientY })
      Object.defineProperty(event, 'timeStamp', { value: 1000 + timeStamp })
      fireEvent(grab, event)
    }
    const Page = ({ onClose }: { onClose?: () => void }) => {
      const [shown, setShown] = useState(true)
      return <AnimatePresence>{shown && <BottomSheet title="Options" onClose={onClose ?? (() => setShown(false))}><button>Row</button></BottomSheet>}</AnimatePresence>
    }
    const scrim = () => Number(document.querySelector<HTMLElement>('.bottom-sheet-scrim')!.style.opacity)

    it('follows the finger from rest with the page lighting up, comes back and then leaves', async () => {
      render(<Page />)
      const sheet = screen.getByRole('dialog', { name: 'Options' })
      await waitFor(() => expect(sheet.style.transform).toBe('none'))
      send('pointerDown', 0, 500)
      send('pointerMove', 300, 600)
      await frame()
      expect(sheet.style.transform).toBe('translateY(60px)')
      expect(scrim()).toBeCloseTo(0.85)
      send('pointerMove', 600, 520)
      send('pointerUp', 900, 520)
      await waitFor(() => expect(sheet.style.transform).toBe('none'))
      send('pointerDown', 2000, 500)
      send('pointerMove', 2300, 635)
      send('pointerUp', 2600, 635)
      await frame()
      expect(parseFloat(sheet.style.transform.slice('translateY('.length))).toBeGreaterThanOrEqual(81)
      await waitFor(() => expect(sheet).not.toBeInTheDocument())
    })

    it('is caught where it is while opening, and goes on once let go', async () => {
      render(<Page onClose={() => undefined} />)
      const sheet = screen.getByRole('dialog', { name: 'Options' })
      const place = () => parseFloat(sheet.style.transform.slice('translateY('.length)) * (sheet.style.transform.includes('%') ? 4 : 1)
      await frame()
      await frame()
      send('pointerDown', 0, 500)
      await frame()
      const caught = place()
      expect(caught).toBeGreaterThan(0)
      await frame()
      await frame()
      expect(place()).toBe(caught)
      send('pointerMove', 100, 510)
      await frame()
      expect(place()).toBeCloseTo(caught + 6)
      send('pointerUp', 400, 510)
      await waitFor(() => expect(sheet.style.transform).toBe('none'))
    })
  })

  it('returns to the field being edited after a dialog over it, and to the opener once closed', async () => {
    function Page() {
      const [editing, setEditing] = useState(false)
      const [asking, setAsking] = useState(false)
      return <>
        <button onClick={() => setEditing(true)}>Edit</button>
        <AnimatePresence>{editing && <BottomSheet title="Edit workout" suspended={asking} onClose={() => setEditing(false)}>
          <input aria-label="Weight" /><input aria-label="Reps" onKeyDown={(event) => { if (event.key === 'a') setAsking(true) }} />
        </BottomSheet>}</AnimatePresence>
        <AnimatePresence>{asking && <ConfirmDialog message="Leave?" onCancel={() => setAsking(false)} onConfirm={() => undefined} />}</AnimatePresence>
      </>
    }
    render(<Page />)
    const opener = screen.getByRole('button', { name: 'Edit' })
    opener.focus()
    fireEvent.click(opener)
    const reps = screen.getByRole('textbox', { name: 'Reps' })
    reps.focus()
    fireEvent.keyDown(reps, { key: 'a' })
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(reps).toHaveFocus()
    fireEvent.keyDown(reps, { key: 'Escape' })
    await waitFor(() => expect(opener).toHaveFocus())
  })
})

describe('ConfirmDialog', () => {
  it('asked again while it still fades out, it takes answers and starts on Cancel', () => {
    const onConfirm = vi.fn()
    function Page() {
      const [open, setOpen] = useState(false)
      return <>
        <button onClick={() => setOpen(true)}>Ask</button>
        <AnimatePresence>{open && <ConfirmDialog message="Delete?" confirmLabel="Delete" danger onCancel={() => setOpen(false)} onConfirm={() => { onConfirm(); setOpen(false) }} />}</AnimatePresence>
      </>
    }
    render(<Page />)
    const ask = screen.getByRole('button', { name: 'Ask' })
    ask.focus()
    fireEvent.click(ask)
    const remove = screen.getByRole('button', { name: 'Delete' })
    remove.focus()
    fireEvent.click(remove)
    expect(ask).toHaveFocus()
    fireEvent.click(ask)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(document.body.style.overflow).toBe('hidden')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onConfirm).toHaveBeenCalledTimes(2)
    expect(document.body.style.overflow).toBe('')
  })

  it('answers once and lets go of the page while it fades out', async () => {
    const onConfirm = vi.fn()
    function Page() {
      const [open, setOpen] = useState(true)
      return <AnimatePresence>{open && <ConfirmDialog message="Delete?" confirmLabel="Delete" onCancel={() => setOpen(false)} onConfirm={() => { onConfirm(); setOpen(false) }} />}</AnimatePresence>
    }
    render(<Page />)
    const dialog = screen.getByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(dialog).toBeInTheDocument()
    expect(dialog.closest('[inert]')).not.toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.body.style.overflow).toBe('')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onConfirm).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
  })
})
