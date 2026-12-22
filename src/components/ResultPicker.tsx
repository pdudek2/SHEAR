import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { AnimatePresence } from 'framer-motion'
import BottomSheet from './BottomSheet'

export function ResultPicker<K extends string>({ title, value, options, onChange }: {
  title: string
  value: K
  options: readonly { key: K; label: string; disabled?: boolean }[]
  onChange: (value: K) => void
}) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="result-picker" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      {options.find(item => item.key === value)?.label}<ChevronDown size={16} />
    </button>
    <AnimatePresence>{open && <BottomSheet title={title} onClose={() => setOpen(false)}>
      {options.map(({ key, label, disabled }) => <button type="button" key={key} className="result-option" disabled={disabled}
        aria-pressed={key === value} onClick={() => { onChange(key); setOpen(false) }}>
        {label}{key === value && <Check size={18} />}
      </button>)}
    </BottomSheet>}</AnimatePresence>
  </>
}
