import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router-dom'
import { useMotionValueEvent, type MotionValue } from 'framer-motion'
import LandingCompression from './LandingCompression'
import { landingDays, type LandingDay } from '../shared/landingDay'
import { readLandingPlan, saveLandingPlan } from '../lib/landingPlanStorage'

// The parser is its own chunk, loaded after the page has rendered.
async function readPlan(text: string): Promise<{ text: string; days: LandingDay[]; unread: number }> {
  const { parsePlanText } = await import('../shared/planText')
  const parsed = parsePlanText(text)
  return { text, days: landingDays(parsed), unread: parsed.skipped.filter((line) => line.reason !== 'comment' && line.reason !== 'warmUp' && line.reason !== 'emptyDay').length }
}

const NOTE = 'push\nbench 4x6 80\nincline db 3x10 26\nohp 3x8 40\nwznosy bokiem 3x15 10\nfrench press 3x12 30\ndipy 3x8'

interface Props {
  // How far the result has come into view, 0 to 1; its day is cut only once it is there.
  seen: MotionValue<number>
  onMinutes: (min: number) => void
  onShow: () => void
  // The visitor's own plan once it is read, or null; every way into an account takes it along.
  onPlan: (text: string | null) => void
}

export default function LandingPaste({ seen, onMinutes, onShow, onPlan }: Props) {
  const [text, setText] = useState(() => readLandingPlan() ?? NOTE)
  const [first] = useState(text)
  const [result, setResult] = useState<{ text: string; days: LandingDay[]; unread: number } | null>(null)
  const [run, setRun] = useState(0)
  const [dayIndex, setDayIndex] = useState(0)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  useMotionValueEvent(seen, 'change', (value) => setReady(value > 0.6))

  useEffect(() => {
    void readPlan(first).then((read) => setResult((old) => old ?? read))
  }, [first])
  const own = result && result.text !== NOTE ? result.text : null
  useEffect(() => onPlan(own), [onPlan, own])

  async function show(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!text.trim()) {
      setError('Paste a plan first, one exercise per line.')
      return
    }
    const read = await readPlan(text)
    if (!read.days.length) {
      setResult(null)
      setError('No exercises found. Put one exercise per line, like “Squat 3x5 100”.')
      return
    }
    setError('')
    setDayIndex(0)
    setRun((value) => value + 1)
    flushSync(() => setResult(read))
    onShow()
  }

  const day = result?.days[dayIndex]

  return (
    <div className="landing-paste">
      <form onSubmit={show} className="landing-paste-form">
        <label htmlFor="landing-plan">Your plan</label>
        <textarea
          id="landing-plan"
          value={text}
          onChange={(event) => { setText(event.target.value); setError('') }}
          rows={7}
          spellCheck={false}
          aria-describedby={error ? 'landing-plan-error' : undefined}
        />
        {error && <p id="landing-plan-error" className="landing-paste-error" role="alert">{error}</p>}
        <button type="submit" className="ui-button ui-button--primary">Show my short day</button>
      </form>

      {result && day && (
        <div className="landing-paste-result">
            {result.days.length > 1 && (
              <div className="landing-paste-days" role="radiogroup" aria-label="Day">
                {result.days.map((entry, index) => (
                  <button key={`${entry.name}-${index}`} type="button" role="radio" aria-checked={index === dayIndex} onClick={() => setDayIndex(index)}>
                    {entry.name}
                  </button>
                ))}
              </div>
            )}
            <LandingCompression key={`${run}-${dayIndex}`} day={day} playing="once" ready={ready} onMinutes={onMinutes} />
            {result.unread > 0 && <p className="landing-paste-note">{result.unread} {result.unread === 1 ? 'line' : 'lines'} not read</p>}
            {own && (
              <Link to="/register" className="landing-paste-carry" onClick={() => saveLandingPlan(own)}>
                Create an account with this plan
              </Link>
            )}
        </div>
      )}
    </div>
  )
}
