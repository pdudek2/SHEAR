import { useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { Check, ChevronDown } from 'lucide-react'
import BottomSheet from '../components/BottomSheet'
import type { PrimaryGoal, UserProfile } from '../lib/userProfile'
import './profile.css'

const GOALS: { value: PrimaryGoal; label: string }[] = [
  { value: 'strength', label: 'Strength' },
  { value: 'hypertrophy', label: 'Muscle growth' },
  { value: 'endurance', label: 'Endurance' },
  { value: 'weight_loss', label: 'Fat loss' },
]

type Preferences = Pick<UserProfile, 'primaryGoal' | 'weeklyGoal' | 'units'>
type Props = Preferences & {
  disabled: boolean
  compactGoal?: boolean
  onChange: (patch: Partial<Preferences>) => void
}

export function TrainingPreferences({ primaryGoal, weeklyGoal, units, disabled, compactGoal, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const choices = (
    <div className="settings-list" role="group" aria-label="Primary goal">
      {GOALS.map(({ value, label }) => (
        <button key={value} type="button" disabled={disabled} aria-pressed={primaryGoal === value} onClick={() => { onChange({ primaryGoal: value }); setOpen(false) }}>
          {label}{primaryGoal === value && <Check size={21} />}
        </button>
      ))}
    </div>
  )
  return <>
    {compactGoal ? <>
      <button className="entry-goal" type="button" aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => setOpen(true)}>
        Primary goal <span>{GOALS.find(goal => goal.value === primaryGoal)?.label}<ChevronDown size={17} /></span>
      </button>
      <AnimatePresence>
        {open && <BottomSheet title="Primary goal" onClose={() => setOpen(false)}>{choices}</BottomSheet>}
      </AnimatePresence>
    </> : <>
      <h2>Primary goal</h2>
      {choices}
    </>}
    <div className="settings-frequency">
      <h2 id="profile-frequency">Workouts per week {weeklyGoal > 7 && <output>{weeklyGoal}</output>}</h2>
      <div className="settings-numbers" role="group" aria-label="Workouts per week">
        {[1, 2, 3, 4, 5, 6, 7].map(n => (
          <button key={n} type="button" disabled={disabled} aria-pressed={weeklyGoal === n} onClick={() => onChange({ weeklyGoal: n })}>{n}</button>
        ))}
      </div>
    </div>
    <div className="settings-units">
      <h2 id="profile-units">Weight units</h2>
      <div className="settings-toggle" role="group" aria-labelledby="profile-units">
        {(['kg', 'lbs'] as const).map(unit => (
          <button key={unit} type="button" disabled={disabled} aria-pressed={units === unit} onClick={() => onChange({ units: unit })}>{unit}</button>
        ))}
      </div>
    </div>
  </>
}
