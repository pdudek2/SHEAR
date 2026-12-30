import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import WeightInput from '../workout/WeightInput'
import { displayWeightStringToKg, kgStringToDisplayWeight } from '../../shared/weightUnits'

function StoredAsNumber() {
  const [weight, setWeight] = useState(0)
  return <WeightInput aria-label="Weight" units="kg" value={weight === 0 ? '' : String(weight)} onValueChange={(value) => setWeight(Number(value) || 0)} />
}

describe('WeightInput', () => {
  it('keeps a typed weight below 1 when the caller shows 0 as empty', () => {
    render(<StoredAsNumber />)
    const input = screen.getByRole('spinbutton', { name: 'Weight' })
    for (const key of '0.5') fireEvent.change(input, { target: { value: `${(input as HTMLInputElement).value}${key}` } })
    expect(input).toHaveValue('0.5')
  })

  it('keeps both decimals while typing pounds, then shows the usual rounded weight on blur', () => {
    function Pounds() {
      const [kg, setKg] = useState('')
      return <WeightInput units="lbs" value={kgStringToDisplayWeight(kg, 'lbs')} onValueChange={value => setKg(displayWeightStringToKg(value, 'lbs'))} />
    }
    render(<Pounds />)
    const input = screen.getByRole('spinbutton')
    fireEvent.change(input, { target: { value: '198,75' } })
    expect(input).toHaveValue('198.75')
    fireEvent.blur(input)
    expect(input).toHaveValue('198.8')
  })

  it('selects the whole value when a focused field is tapped again, so typing replaces it', () => {
    render(<WeightInput aria-label="Weight" units="kg" value="92.5" onValueChange={() => undefined} />)
    const input = screen.getByRole('spinbutton', { name: 'Weight' }) as HTMLInputElement
    input.focus()
    input.setSelectionRange(1, 1)
    fireEvent.pointerDown(input)
    fireEvent.click(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4])

    // A first tap focuses the field; its own focus handling decides the selection.
    input.blur()
    input.setSelectionRange(1, 1)
    fireEvent.pointerDown(input)
    input.focus()
    // jsdom has no caret handling, so this checks the browser is told not to drop the selection on release.
    expect(fireEvent.mouseUp(input)).toBe(false)
    fireEvent.click(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1])
  })
})
