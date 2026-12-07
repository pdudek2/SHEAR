import type { weekMeasure } from '../shared/week'
import { formatCountChange } from '../shared/progress'
import { pluralize } from '../lib/pluralize'
import { formatCompactVolume } from '../lib/weightUnits'
import { weekCountLabel } from '../lib/workoutCopy'
import type { Units } from '../lib/userProfile'

type Week = ReturnType<typeof weekMeasure>

// This week on Progress, in Train's measure; a tile without a value is left out.
export function WeekTiles({ week, goal, units }: { week: Week; goal: number; units: Units }) {
  const delta = week.done - week.previousDone
  const peak = week.peakDay
  const tiles = [
    { label: 'Workouts', value: weekCountLabel(week.done, goal), copy: `${delta === 0 ? 'No change' : formatCountChange(delta)} compared with last week` },
    // With one training day its volume is the week's, which the chart above already shows.
    peak && { label: 'Strong day', value: peak.label, copy: `${peak.volume === week.volume ? '' : `${formatCompactVolume(peak.volume, units)} • `}${peak.sets} ${pluralize(peak.sets, 'set', 'sets')}` },
    week.averageMinutes > 0 && {
      label: 'Average session',
      value: `${week.averageMinutes} min`,
      copy: week.done > 1 && week.volume > 0 ? `${formatCompactVolume(Math.round(week.volume / week.done), units)} per workout` : null,
    },
  ].filter((tile) => !!tile)
  return (
    <div className="progress-week">
      <div className="progress-section-head">
        <h2>This week</h2>
      </div>
      <dl>
        {tiles.map((tile) => (
          <div key={tile.label}>
            <dt>{tile.label}</dt>
            <dd>{tile.value}</dd>
            {tile.copy && <dd>{tile.copy}</dd>}
          </div>
        ))}
      </dl>
    </div>
  )
}
