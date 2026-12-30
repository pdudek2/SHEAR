import { useState, type InputHTMLAttributes } from 'react'
import { selectOnRetap } from './sessionHelpers'
import { acceptSetInput } from '../../shared/setInput'
import { displayWeightStringToKg, kgStringToDisplayWeight, type WeightUnits } from '../../shared/weightUnits'

function sanitizeDecimal(raw: string): string {
  return raw.replace(/,/g, '.').replace(/[^\d.]/g, '').replace(/^(\d*\.?\d*).*$/, '$1')
}

interface WeightInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'inputMode'> {
  value: string
  units: WeightUnits
  onValueChange: (value: string) => void
}

// A number input would show the browser locale's separator and hide what was typed, so "93,75" sat next to "93.75".
export default function WeightInput({ value, units, onValueChange, onBlur, ...props }: WeightInputProps) {
  const [draft, setDraft] = useState<string | null>(null)
  // Compare in display precision: 198.75 lb comes back as 198.8 and "0." can come back as an empty field.
  const formatted = draft !== null ? kgStringToDisplayWeight(displayWeightStringToKg(draft, units), units) : ''
  const showDraft = draft !== null && (Number.parseFloat(formatted) || 0) === (Number.parseFloat(value) || 0)
  const shown = showDraft ? draft : value

  return (
    <input
      {...selectOnRetap}
      {...props}
      type="text"
      role="spinbutton"
      inputMode="decimal"
      value={shown}
      data-long-value={shown.length > 5 || undefined}
      onChange={(event) => {
        const next = sanitizeDecimal(event.target.value)
        if (!acceptSetInput(next, shown, 'weight', units)) return
        setDraft(next)
        onValueChange(next)
      }}
      onBlur={(event) => {
        setDraft(null)
        onBlur?.(event)
      }}
    />
  )
}
